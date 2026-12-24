# SECP-PHASE4-SST-WALL-BOUNDARY-CONDITION-AND-TURBULENT-FRICTION-REMEDIATION-001

**الحكم النهائي:** `PARTIAL` — **لا اعتماد إنتاجي** (`productionCapable = false`)

> العقيدة التنفيذية: `TAMPER-EVIDENT AND FAIL-CLOSED` | `ZERO COSMETIC CLOSURE` | `READ-ONLY GATE350` | `productionCapable = false`

---

## 1. ملخص تنفيذي

تمت معالجة عيوب المعالجة الجدارية الستة القابلة للإغلاق جراحيًا (`DEF-SST-01`, `DEF-SST-02`, `DEF-SST-03`, `DEF-SST-04`, `DEF-SST-06`, `DEF-SST-07`) داخل مسار `SST k-omega` وتوحيد شروط الحدود بين `ScalarTransportDiscretizer` و`SstKomegaModel` و`Fvm3DNavierStokesSolver` و`ConservationEnforcementEngine`، مع إبقاء `DEF-SST-05` (`FIRST_ORDER_UPWIND` / عدم وجود تصحيح non-orthogonal) **مؤجلاً خارج النطاق (`DEFERRED_OUT_OF_SCOPE`)** دون إعادة كتابة الحلّال الأساسي.

النتيجة الفيزيائية الأبرز على قناة الاضطراب ثنائية الأبعاد ($\text{Re}_H = 5\times 10^4, L/H = 60$, الشبكات `32×8`, `32×16`, `32×32`, جميعها داخل $y^+ \in [30, 300]$):
- **اختفى التباعد الرتيب في معامل الاحتكاك** (`5.19% → 6.30% → 10.08%`, $p=-1.766$ قبل الإصلاح) واستقرّت الشبكات الثلاث حول `0.004672–0.004697` (**خطأ `3.79%–4.29%` مقابل Dean 1978**، وتفاوت شبكي كلي `0.5%`).
- **انخفض اختلال توازن الزخم-القص عند المخرج** $|\tau_w - (H/2)|dp/dx||$ على الشبكة الدقيقة `32×32` من **`7.63%`** إلى **`1.26%`** (تحسن ~6×).
- **تحسن التقارب الرتيب لـ `U_c/U_b`** من $p = 0.377$ إلى **`p = 1.344`** (`tol=1e-4`) و**`p = 1.510`** (`tol=1e-5`).
- **انخفض خطأ معادلة TKE المتقطعة** (مع تمرير `inletK` المطابق لشرط المدخل) إلى **`0.144%` (`8×4`) → `0.046%` (`16×8`) → `0.026%` (`40×8`)**.
- **تطابقت $\omega_P$ الجدارية** مع القيمة التحليلية المتزنة $u_\tau / (\sqrt{\beta^*}\kappa d_w)$ ضمن **`0.001%–0.010%`**.

رغم هذا التحسن الجوهري، يبقى الحكم **`PARTIAL`** لأن:
1. سلوك `cfFanningExit` لا يزال متذبذبًا طفيفًا (`OSCILLATORY` بنطاق `0.5%`) ولم يُبلغ بعد تقاربًا رتيبًا من الرتبة الأولى/الثانية.
2. الشبكة `32×32` وصلت `MAX_ITERATIONS` بسبب `continuityL1` (`1.42e-4` عند `tol=1e-4`, `4.15e-5` عند `tol=1e-5`) رغم هبوط `momentumLinf` إلى `4.88e-6` / `3.58e-8` (لم تُرخَ أي سماحيات).
3. `DEF-SST-05` (`FIRST_ORDER_UPWIND` فقط) مؤجل، ولا توجد حزم بيانات DNS مرجعية (مثل Moser–Kim–Mansour 1999) للتحقق النقطي من مقاطع `u+`/`k`/إجهاد Reynolds.
4. `Gate350` بقي `READ-ONLY` بالكامل مع تطابق SHA-256 لكل الملفات المحمية الخمسة.

---

## 2. مصفوفة معالجة العيوب (`DEF-SST-01` .. `DEF-SST-07`)

| العيب | الخطورة | الحالة | المكوّن | السبب الجذري | الإصلاح الجراحي | اختبار الانحدار |
|---|---|---|---|---|---|---|
| `DEF-SST-01` | HIGH | `CLOSED` | `ScalarTransportDiscretizer`, `SstKomegaModel`, `Fvm3DNavierStokesSolver` | تطبيق شرط Low-Re Dirichlet $\omega_{\text{wall}} = 60\nu/(\beta_1 d^2)$ حتى تحت `LOG_LAW_WALL_FUNCTIONS` | تحت دوال اللوغاريتم: `NEUMANN_ZERO` على الجدران + قيد جبري لمركز الخلية $\omega_P = u_\tau/(\sqrt{\beta^*}\kappa d_w)$ من `UnifiedWallShear`؛ تحت `WALL_RESOLVED_LOW_RE`: إبقاء صيغة Menter (2003) باستخدام $\nu$ الجزيئية | `WBC-1`, `WBC-6` |
| `DEF-SST-02` | HIGH | `CLOSED` | `ScalarTransportDiscretizer`, `SstKomegaModel`, `ConservationEnforcementEngine` | شرط $k_{\text{wall}}=0$ بانتشار مضطرب $\mu + \sigma_k \mu_t$ في جميع الأنظمة بما في ذلك محرك فرض الحفظ | تحت دوال اللوغاريتم: `NEUMANN_ZERO` وتدفق جداري صفري؛ تحت `WALL_RESOLVED_LOW_RE`: $k_{\text{wall}}=0$ مع انتشار جزيئي $\mu$ فقط ($\nu_t\|_{\text{wall}}=0$) | `WBC-1`, `WBC-6`, `WSC-2`, `WALL-SENSITIVITY-6` |
| `DEF-SST-03` | MEDIUM | `CLOSED` | `Fvm3DNavierStokesSolver` | عدم اتساق `computeScalarGradient` لـ `grad_k` و`grad_omega` مع شروط مصفوفة النقل | مواءمة `grad_k` و`grad_omega` (قبل التحديث وبعده) حرفيًا مع نمط الجدار النشط | `WBC-6` |
| `DEF-SST-04` | MEDIUM | `CLOSED` | `UnifiedWallShear.getWallFaceVelocityForGradient` | `duLog = u_tau / kappa` سبّب انحياز ميل Gauss–Green قدره `-22.53%` (`0.7747×`) | اعتماد `duLog = min((2 - 0.5*ln(3)) * u_tau/kappa, uTanMag)` ما يعطي نسبة ميل **`1.000000000000`** (`-1.64e-14%`) | `WBC-2`, `WSC-1`, `IQ-2` |
| `DEF-SST-05` | MEDIUM | `DEFERRED_OUT_OF_SCOPE` | `Fvm3DNavierStokesSolver` | `FIRST_ORDER_UPWIND` فقط بلا TVD أو تصحيح انحراف الشبكة | مؤجل لتجنب خلط إصلاح شروط الحدود الجدارية بإعادة بناء مخطط الحمل | موثّق في الحكم `PARTIAL` |
| `DEF-SST-06` | MEDIUM | `CLOSED` | `UnifiedWallShear.evaluateDean1978Applicability` | غياب فحوص توافق `y+` والاتزان الهيدروديناميكي و`f_D`/`D_h`/`U_c/U_b` | توسيع التدقيق وربط `eligibleForDeanBenchmarkPass` بتوافق الجدار والاتزان $|\tau_w - \frac{H}{2}|dp/dx||$ | `WBC-5`, `WBC-6` |
| `DEF-SST-07` | LOW | `CLOSED` | `SstWallDistance` | إدراج `WALL_SLIP` خطأً ضمن الجدران واستخدام مسافة إقليدية قد تبالغ على الشبكات المشدودة | حذف `WALL_SLIP` واستخدام الإسقاط العمودي ضمن بصمة الوجه مع رجوع إقليدي آمن | `WBC-3` |

---

## 3. مقارنة قبل / بعد — قناة مضطربة ثنائية الأبعاد ($\text{Re}_H = 5\times 10^4, L/H = 60$)

القيم المرجعية — **Dean (1978)**: $C_f = 0.004882$, $f_D = 0.019527$, $U_c/U_b = 1.1290$ | **Petukhov (1970)**: $f_D = 0.017992$.

| الشبكة | المؤشر | قبل الإصلاح | بعد الإصلاح (`tol=1e-4`) | تشخيصي (`tol=1e-5`) |
|---|---|---|---|---|
| `32×8` | `cfExit` (خطأ Dean) | `0.004629` (`5.19%`) | **`0.004674` (`4.26%`)** | **`0.004677` (`4.20%`)** |
| `32×16` | `cfExit` (خطأ Dean) | `0.004574` (`6.30%`) | **`0.004672` (`4.29%`)** | **`0.004694` (`3.84%`)** |
| `32×32` | `cfExit` (خطأ Dean) | **`0.004390` (`10.08%`)** | **`0.004697` (`3.79%`)** | **`0.004662` (`4.51%`)** |
| `32×32` | `tauParity` | **`7.63%`** | **`1.26%`** | **`1.51%`** |
| `32×32` | `U_c/U_b` (خطأ Dean) | `1.0917` (`3.30%`) | **`1.0931` (`3.18%`)** | **`1.0929` (`3.20%`)** |
| `32×32` | فرق $\omega_P$ المتزنة | غير منطبق (BC خاطئ) | **`0.001%`** | **`0.000%`** |
| GCI | `cfFanningExit` | `MONOTONIC_DIVERGENT` ($p=-1.766$) | `OSCILLATORY` (نطاق `0.5%`) | `OSCILLATORY` (نطاق `0.7%`) |
| GCI | `uCenterOverUb` | `MONOTONIC_CONVERGENT` ($p=0.377$) | **`MONOTONIC_CONVERGENT` ($p=1.344$)** | **`MONOTONIC_CONVERGENT` ($p=1.510$)** |

### فحص طول التطوير ($\text{Re}_H = 27{,}390$) وفحص Low-Re
- `L/H = 50` (`40×8`): `cfExit = 0.005340` (**خطأ `5.90%`**، كان `10.00%`)، `tauParity = 2.16%`، `ACCEPT`.
- `L/H = 80` (`64×8`): `cfExit = 0.005370` (**خطأ `5.36%`**، كان `7.22%`)، `tauParity = 2.38%`، `ACCEPT`.
- مسبار `WALL_RESOLVED_LOW_RE` (`20×64`, $\text{Re}_H=10^4$): $y^+ \in [4.37, 7.03]$، `compatible = false`، `REJECT` مغلق للفشل (fail-closed) بالسبب الصريح.

---

## 4. الحراسة العدائية (Adversarial Fail-Closed)

أُضيفت حراس صريحة وتحقق منها عبر `WBC-4` و`WBC-5` و`WSC-3`:
- رفض أي `wallTreatmentMode` غير معروف برمي `[INVALID_WALL_TREATMENT_MODE]` (لا تبديل صامت).
- رفض تمرير `WALL_SLIP` أو `SYMMETRY` إلى `evaluateUnifiedWallFace` برمي `[CONFLICTING_WALL_BC]`.
- رفض مسافات الجدار المفقودة أو الصفرية أو غير المنتهية برمي `[INVALID_WALL_DISTANCE]`.
- رفض السرعات/المواد غير المنتهية (بما فيها `NaN` قبل شرط `uTanMag > 1e-12`) برمي `[NON_FINITE_WALL_SHEAR]` و`[INVALID_MATERIAL_PROPERTIES]`.
- رفض النطاق الانتقالي ($5 < y^+ < 30$) وما دون/فوق الحدود المصرح بها في كلا النمطين.
- رفض أي `cellValueOverrides` خارج النطاق أو غير منتهية برمي `[SCALAR_TRANSPORT_INVALID_CELL_OVERRIDE]`.

---

## 5. التحقق وسلامة الملفات المحمية

- **Vitest**: `10/10` ملفات اختبار، `83/83` اختبارًا ناجحًا (`Phase4SstWallBcRemediation001`, `Phase4SstWallShearCoupling001`, `Phase4SstIndependentQualification001`, `Phase4SstEnergyYPlusBenchmark001`, `Phase4Sst3DMomentumRemediation001`, `Phase4SstEndToEndMms001`, `Phase4SstKomegaPhysicsCompleteness001`, `Phase4TurbulencePhysicsCompleteness001`, `Phase4P0PartialClosure002`, `Phase4P0CriticalRemediation`).
- **بصمات SHA-256 للملفات المحمية** (`READ-ONLY GATE350` — مطابقة بت-لبت):
  - `HardAcceptanceGate350.ts`: `5b08b51d2865446b64e4cde8ae7d289d86180976891e40c901ab93b9b5521b16`
  - `Gate350RealNodeBindings.ts`: `24830c5a471d5fa3cc6408cf34797349c98ba3ec0ea5f6378ad0043509e44ca7`
  - `Gate350P0CriticalBindings.ts`: `8fc76b74124e36b88729773f0eae716fc03881ab179ecf185e8a35d7c1b99c05`
  - `Gate350P1RealBindings.ts`: `3c10ba76ded5ce910db303fb93817c51d2b23801a6cc58bed9f51ffdf62153da`
  - `ProductionArtifactValidator.ts`: `3644a6b9de3472b2ca6f95ce969613a38753c2d49bb63a8c4a2cb5e1a86f4c71`
- المصفوفة الرقمية الكاملة وبصمات الملفات المعدلة محفوظة في:
  `docs/SECP-PHASE4-SST-WALL-BC-REMEDIATION-MATRIX-001.json`
