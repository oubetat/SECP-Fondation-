# SECP-PHASE4-CFD-NACA0012-SST-TVD-AND-RHIE-CHOW-REMEDIATION-BLUEPRINT-010

- **الحكم النهائي (Verdict):** `BLUEPRINT_COMPLETE`
- **بوابة الاعتماد:** **`PATCH_AUTHORIZATION_REQUIRED`**
- **نوع المهمة:** مخطط تصحيحي مشتق رياضياً للقراءة فقط (**0 ملفات مصدرية أو اختبارات معدّلة**)
- **المستند المرجعي:** `SECP-PHASE4-CFD-NACA0012-STAGNATION-PRESSURE-AND-SST-TVD-DIVERGENCE-ROOT-CAUSE-009`
- **الثوابت المحفوظة:**
  - `productionCapable = false`
  - `physicalQualification = NOT_PROVEN`
  - `thermalQualification = UNPROVEN`
  - المخطط الافتراضي للحمل: `FIRST_ORDER_UPWIND`
  - صفر تعديلات على ملفات المصدر أو الاختبارات التاريخية أو ملفات الاعتماد المحمية (`9/9`).

---

## P0 — نقل `SST/TVD` حافظ للموجبية (Positive-Preserving Transport)

### العيوب المرصودة على مستوى المصدر
1. `src/engine/cfd3d/fvm/ScalarTransportDiscretizer.ts:745-750` — طرح `deltaF` صراحةً من `b[upwindId]` يُنتج `b[i] < 0`، بينما الحقول `requireNonNegativeScalar` و`requireStrictlyPositiveScalar` (`lines 92-93`) مُعلنة دون أي تفعيل.
2. `src/engine/cfd3d/solvers/rans/SstKomegaModel.ts:314-317, 345, 351, 564-569` — حد الانتشار المتقاطع `crossDiffusion` (`line 345`) يقسم مباشرةً على `Math.max(oi, 1e-10)` بلا سقف فيزيائي، ثم يعيد `sourceLinear` (`line 568`) القسمة مرة ثانية على `Math.max(oi, 1e-10)` مولداً صلابة **`O(1/ω²)`**؛ كما يقفز `p_omega` (`line 351`) فجأةً إلى `0` عند `mutVal <= 1e-12`.
3. `src/engine/cfd3d/Fvm3DNavierStokesSolver.ts:1255-1274` — القصّ الصامت `Math.max(rawK/rawOmega, 1e-10)` يخفي القيم السالبة الناتجة عن كسر مصفوفة `M` ويغذّي `ω = 1e-10` مباشرةً في مقام `CD_kω`.

### الاشتقاق الرياضي للحل المقترح
- **المستوى الأساسي `Tier A` (موصى به — حفظ صارم للكتلة في كل تكرار):**
  بالنسبة للتدفق المؤجّل على الوجه `f` من خلية الريح `U` إلى `D`:
  $$\delta F_f = |F_f|\,\alpha_f\,(\phi_D^* - \phi_U^*), \quad 0 \le \alpha_f \le 1$$
  يُطبّق معامل تقييد موجبية متماثل لكل خلية `U`:
  $$\theta_U = \min\!\left(1,\; \frac{\phi_U^*\, a_{P,U}^{\text{FOU}}}{\max\!\left(\sum_{f:\,U,\;\delta F_f > 0} \delta F_f,\; 10^{-30}\right)}\right)$$
  ويُضاف `-\theta_f \delta F_f` إلى `b[U]` و`+\theta_f \delta F_f` إلى `b[D]` بحيث يتحقق شرطان معاً:
  1. **`b[i] >= 0`** دائماً (مع حفاظ مصفوفة `FOU` على خاصية `M-matrix`، إذن `A^{-1} >= 0` وتُضمن `raw φ >= 0` قبل أي قصّ).
  2. **حفظ حجمي تام في كل تكرار** (`sum_f [-\theta_f\delta F_f + \theta_f\delta F_f] = 0` بدقة الآلة).
- **المستوى المكمل `Tier B` (فقط للانتشار المتقاطع غير المتعامد السالب `qNonOrth`):**
  تفكيك باتانكار عند المكرر الموجب $\phi_i^* > 0$: إن كان $s_i \ge 0$ يُضاف إلى `b[i]`، وإن كان $s_i < 0$ يُنقل ضمنياً إلى القطر `A[i,i] += (-s_i)/\phi_i^*` مع تسجيل أي عدم اتزان عابر صراحةً في التشخيصات (ويتلاشى هذا الفارق تماماً إلى `0` عند النقطة الثابتة $\phi_i = \phi_i^*$).
- **خطية المصادر الصريحة والضمنية:**
  - معادلة $k$: $S_c = \max(P_k, 0) \ge 0$، $S_p = -\beta^* \rho \omega^* \le 0$ (قطر ضمني).
  - معادلة $\omega$: $S_c = \max(P_\omega, 0) + \max(CD, 0) \ge 0$، $S_p = -\beta \rho \omega^* + \min(CD, 0)/\omega^* \le 0$ (قطر ضمني).
  - **إصلاح استمرارية `P_ω` (`line 351`):** عند `mutVal <= 1e-12` وقبل تنشيط محدد الإنتاج، تُستخدم الصيغة التحليلية غير المقصوصة $\gamma \rho S^2$ (Menter 2003).
- **تحليل مقام `CD_kω` والتمييز بين الحد الفيزيائي والأرضية الاعتباطية:**
  - الأرضية الاعتباطية `1e-10 [1/s]` أصغر بـ `6–12` مرتبة عشرية من مقياس الجريان الخارجي الفيزيائي، لذا فإن القسمة عليها تُنشئ شذوذاً اصطناعياً.
  - يجب فصل أرضية `CD_komega` الخاصة بدالة المزج `F1` (`1e-10`) عن مقام حد المصدر في معادلة النقل، واستخدام مقياس فيزيائي:
    $$\omega_{\text{cd,floor}} = \max\!\left(10^{-4}\,\omega_{\text{inlet}},\; 10^{-4}\,\frac{U_\infty}{L_{\text{char}}}\right)$$
    مع عدّاد تشخيصي `cdFloorHitCount`.
- **سلوك الإغلاق الآمن (`Fail-Closed`):** فحص `rawK` و`rawOmega` **قبل** أي قصّ؛ عند ظهور قيمة سالبة حقيقية (`raw < -1e-12 * refScale` أو `rawOmega <= 0`) يُسجّل رقم الخلية والتكرار ويُنهى الحل فوراً بحالة `INVALID_NUMERICAL_STATE` دون قصّ صامت.

---

## P1 — سلامة حالات إنهاء المحلّل (Terminal-State Integrity Contract)

### العيوب المرصودة
- `Fvm3DNavierStokesSolver.ts:290-338, 2499, 2512` — شرط التباعد يفحص فقط `maxUnclampedV` و`|P|`، فيُنهي انفجار `ω = 2.41e66` بـ `MAX_ITERATIONS_REACHED`، ويُصنّف `INVALID` فقط لرفض الشبكة (`ogridReport.accepted = false`)، بينما يعيد `SENSITIVE` لو كانت الشبكة مقبولة.
- `IterativeSolver.ts:27, 44-46` — التطبيع `l2 / rhsNorm` يعطي تقارباً كاذباً (`1e-71`) عندما يتضخم `rhsNorm` إلى `1e80`.

### العقد المعماري الجديد (8 محاور مستقلة)
تُفصل المحاور التالية تماماً دون دمجها في `converged`:
1. `linearSolverStatus` (`CONVERGED | MAX_ITERATIONS | STAGNATED | DIVERGED | INVALID_SYSTEM`) مع حارس تضخّم `rhsNorm`.
2. `outerConvergenceStatus` (`CONVERGED | STAGNATED | MAX_ITERATIONS_REACHED | DIVERGED | NOT_RUN`).
3. `turbulenceFiniteValidity` (`VALID | NON_FINITE | OVERFLOW_CATASTROPHIC` بسقف فيزيائي لـ `k`, `ω`, `ν_t/μ`).
4. `positivityValidity` (`VALID | ROUNDOFF_FLOOR_HIT | RAW_NEGATIVE_VIOLATION`) استناداً إلى القيم الخام قبل المعالجة اللاحقة.
5. `residualTrend` (`DECREASING | OSCILLATING | STAGNATED | GROWING_DIVERGENT`).
6. `meshAcceptance` (`ACCEPTED | REJECTED_GEOMETRY | REJECTED_WALL_YPLUS | REJECTED_BOTH`).
7. `conservationValidity` (`VALID | MARGINAL | VIOLATED | UNCHECKED`).
8. `physicalQualification` (`NOT_PROVEN | QUALIFIED_INTERNAL_ONLY | BLOCKED`) — **لا يُرقّى تلقائياً أبداً عند التقارب.**

### أولوية الحالات النهائية الحتمية
1. **`INVALID_NUMERICAL_STATE`** — أي قيمة غير منتهية، مصفوفة غير صالحة، أو سالبية خام في `k/ω` (**بغضّ النظر عن قبول الشبكة**).
2. **`DIVERGED`** — تجاوز حدود السرعة/الضغط/الاضطراب أو نمو بقايا PDE (`kPde/ωPde > 1e6`) (**بغضّ النظر عن قبول الشبكة**).
3. **`STAGNATED`** — ثبات البقايا فوق السماحية دون تباعد خلال نافذة ركود.
4. **`MAX_ITERATIONS_REACHED`** — حالة صالحة ومنتهية وموجبة لم تبلغ السماحية ضمن حد التكرارات.
5. **`CONVERGED_UNQUALIFIED`** — نجحت كل بوابات الحل العددي والحفظ لكن الشبكة مرفوضة أو `y+` غير متوافق أو `physicalQualification = NOT_PROVEN`.
6. **`CONVERGED`** — مخصصة فقط لنجاح البوابات العددية + قبول الشبكة + توافق `y+` + سلامة الحفظ (ولا تعني `productionCapable = true`).

---

## P2 — ربط الضغط بالسرعة في NACA 0012 (Rhie–Chow & Non-Orthogonality)

### العيوب المثبتة في الشيفرة
1. `Fvm3DNavierStokesSolver.ts:1565, 1739, 1770-1772, 1779, 1842, 1916, 1926, 2027` — استخدام متوسط حسابي غير موزون `0.5` لكل من `p_f`, `u*_f`, `∇p_f`, `aP_f`, `p'_f` رغم التمدد الشعاعي `g_eff = 1.739`.
2. `Fvm3DNavierStokesSolver.ts:1776-1785` — يحسب `dp_dn_discrete` على طول المتجه **`e_PN`** (`(p_N - p_P)/d_PN`) بينما يطرح `dp_dn_average` المسقَط على العمود **`n_f`** (`∇p · n_f`). عند `θ > 0` (حتى `39.87°` عند الحافة الأمامية) **لا ينعدم هذا الفرق حتى لحقل ضغط خطي تام `p(x)=g·x`**، فيولّد تدفق كتلة زائفاً مستمراً!
3. `Fvm3DNavierStokesSolver.ts:1782, 1918` — يستخدم `d_f = (A_f · d_PN)/aP_face` بدلاً من الحساس الحجمي الموزون $D_f = w_P(V_P/a_{P,P}) + (1-w_P)(V_N/a_{P,N})$.
4. `Fvm3DNavierStokesSolver.ts:1843, 1932` — معادلة بواسون للضغط تستخدم `ρ A_f²/aP_face` دون الموصّل المتعامد `|E_f|/|d|` أو تصحيح الانتشار المتقاطع المؤجل `∇p' · T_f`.
5. `Fvm3DNavierStokesSolver.ts:1633, 1781` — استخدام `aP_u = aP_unrelaxed / α_u` داخل `Rhie-Chow` دون تصحيح اتساق `Majumdar (1988)`.

### الاشتقاق والتقييم الرياضي لتصحيح `Majumdar`
باستخدام تفكيك `Jasak` (`S_f = E_f + T_f`) من `NonOrthogonalDiffusion.ts:8-10` ووزن التقاطع `w_P = geom.interpWeightOwner`:
1. **تدرّج الضغط المدمج غير المتعامد:**
   $$(\nabla p \cdot \mathbf{n}_f)^{\text{compact}} = \frac{(|E_f|/|\mathbf{d}|)(p_N - p_P) + (\overline{\nabla p})_f \cdot \mathbf{T}_f}{A_f}$$
   ولأي حقل خطي $p(\mathbf{x}) = \mathbf{g}\cdot\mathbf{x}$ يُعطي $(|E_f|/|\mathbf{d}|)(\mathbf{g}\cdot\mathbf{d}) + \mathbf{g}\cdot\mathbf{T}_f = \mathbf{g}\cdot\mathbf{S}_f = A_f(\mathbf{g}\cdot\mathbf{n}_f)$، أي **خطأ صفري تام** في `Rhie-Chow` على أي شبكة غير متعامدة.
2. **معادلة `Majumdar` المتسقة مع الاسترخاء:**
   $$V_{n,f}^{n} = \overline{V_n^*} - \alpha_u \frac{D_f^{\text{unrel}}}{A_f}\!\left[(\nabla p \cdot \mathbf{n}_f)^{\text{compact}} - \overline{\nabla p \cdot \mathbf{n}_f}\right] + (1-\alpha_u)\!\left[V_{n,f}^{n-1} - \overline{V_n^{n-1}}\right]$$
   عند الحالة المستقرة ($V_{n,f}^n = V_{n,f}^{n-1}$, $u^* = u = u^{n-1}$)، تُختصر حدود $(1-\alpha_u)$ ويُقسم الطرفان على $\alpha_u > 0$، فيصبح الحل النهائي **مستقلاً رياضياً تماماً عن $\alpha_u$**.
- **هل تصحيح `Majumdar` مطلوب؟** **نعم**، لإزالة اعتماد `Cp_static` على `α_u` (`0.8 → 1.4125`, `0.5 → 1.5072`, `0.2 → 1.6903`).
- **هل هو كافٍ وحده؟** **لا**؛ لأن تحيز التباطؤ في `FIRST_ORDER_UPWIND` واللا تعامد عند الحافة الأمامية يبقيان `Cp_total > 1.0` حتى عند `α_u = 0.8`. لذا تُصمَّم المعالجة كحزمة متكاملة مع بقاء `FIRST_ORDER_UPWIND` افتراضياً وعدم تعديل `beta` أو `α_u` لملاءمة أرقام Ladson (1988).

---

## P3 — مصفوفة الاختبارات المستقلة (10 اختبارات جديدة، دون المساس بالتاريخية)

| الرمز | الاختبار | المعيار المستقل للنجاح |
|---|---|---|
| `T01` | حفظ موجبية `TVD` | `rawK >= 0`, `rawOmega > 0`, عدم اتزان تدفق `<= 1e-13`, `omMax < 1e5` على `NACA 24x16` |
| `T02` | كشف `rawOmega` السالب | حقن RHS سالب يُنتج `rawOmegaNegativeCount > 0` وحالة `INVALID_NUMERICAL_STATE` بلا قصّ صامت |
| `T03` | اختبارات معادية لمقام `CD_kω` | مسح `ω ∈ [1e-10, 1.0]` مع `∇k·∇ω = ±1e4`: لا انفجار `1/ω²` واستمرارية `P_ω` عند `mut = 1e-12` |
| `T04` | رفض الحالة غير المنتهية/المتفجرة | حقن `NaN/Inf/1e60` على شبكة مقبولة يُعيد دائماً `INVALID_NUMERICAL_STATE` أو `DIVERGED` |
| `T05` | اتساق حالات المحلّل | تحقق جدول الحقيقة للحالات الست؛ `FOU 24x16` المرفوض شبكياً يُعيد `CONVERGED_UNQUALIFIED` لا `INVALID` |
| `T06` | استقلال `Rhie-Chow` عن `α_u` | عند `α_u ∈ {0.2, 0.5, 0.8}`: فرق `maxCpS < 1e-4` وفرق `CL < 1e-4` |
| `T07` | حفظ تدرّج الضغط الخطي | فرض `p(x)=gx·x+gy·y` على شبكة مائلة `θ=35°`: تصحيح `Rhie-Chow` المدمج `<= 1e-12` |
| `T08` | اتساق الهندسة غير المتعامدة | حفظ تدفق الكتلة `<= 1e-14` وعدم توليد سرعة زائفة على `θ ∈ {0°, 35°, 60°}` |
| `T09` | تدقيق حقل `Cp` و`Cp_total` | فحص نسبة الخلايا التي تتجاوز حد برنولي `Cp_total <= 1.0 + tol` على الحقل الكامل (بلا ملاءمة لنقطة واحدة) |
| `T10` | الحفظ ودراسة الشبكة | بدائل `P0-2B` و`WSC-2` المتطابقة هندسياً وبنفس تفاوت التقارب مع تكافؤ قوى `< 1e-12` |

---

## P4 — الملفات المقترحة للتعديل عند منح الإذن والمخاطر

- **الملفات المستهدفة فقط (عند الموافقة على Patch):** `ScalarTransportDiscretizer.ts`, `SstKomegaModel.ts`, `Fvm3DNavierStokesSolver.ts`, `Fvm3DTypes.ts`, `IterativeSolver.ts`، وملف اختبار جديد مستقل `Phase4Mission010IndependentVerification.test.ts`.
- **الملفات المحمية (صفر تعديل):** جميع الملفات التسعة (`HardAcceptanceGate350.ts` ... `Naca0012SstBenchmark.ts`).
- **المخاطر والتوافقية:** الحفاظ على الحقول القديمة في `CfdSolution3D` لتجنب كسر الاستدعاءات، الاحتفاظ بـ `V_{n,f}^{n-1}` بأمان لـ `Majumdar`، تقييد حلقات تصحيح الضغط غير المتعامد بحلقتين للحفاظ على ثبات `IC(0)-PCG`، وإبقاء `FIRST_ORDER_UPWIND` افتراضياً.
- **الحالة النهائية:** **`BLUEPRINT_COMPLETE`** — **`PATCH_AUTHORIZATION_REQUIRED`**.
