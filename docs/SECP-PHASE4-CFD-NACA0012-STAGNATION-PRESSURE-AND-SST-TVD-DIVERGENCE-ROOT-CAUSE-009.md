# SECP-PHASE4-CFD-NACA0012-STAGNATION-PRESSURE-AND-SST-TVD-DIVERGENCE-ROOT-CAUSE-009

- **الحكم النهائي (Verdict):** `ROOT_CAUSE_COMPLETE_WITH_EVIDENCE`
- **نمط المهمة:** عزل الأسباب الجذرية والتحقق للقراءة فقط (**0 ملفات مصدرية أو اختبارات معدّلة**)
- **الثوابت المحفوظة:**
  - `productionCapable = false`
  - `physicalQualification = NOT_PROVEN`
  - `thermalQualification = UNPROVEN`
  - المخطط الافتراضي للحمل: `FIRST_ORDER_UPWIND`
  - الملفات المحمية: `9/9 SHA-256 MATCH`
  - ملفات `Patch-006`: `8/8 SHA-256 MATCH`
  - اختبارات `P0-2B` و`WSC-2` البديلة موثقة ومثبتة تشغيلياً لكنها **غير ملتزمة في المستودع** التزاماً بقيد عدم تعديل ملفات `.ts`.

---

## P0 — سلامة الأدلة والتحقق من البصمات

- تم التحقق من تطابق بصمات `SHA-256` لجميع الملفات المحمية (`9/9` تحت `src/engine/certification/*` و`src/engine/release/*` و`src/engine/cfd3d/*` مطابقة لـ `BLUEPRINT-005.json` و`PATCH-006.json`) وجميع ملفات `Patch-006` (`8/8`).
- بقيت تقارير المهمتين `007` و`008` وملفات الاختبار `Phase4CfdConvergenceProvenanceRemediation001.test.ts` و`Phase4SstWallShearCoupling001.test.ts` دون أي تعديل.
- **تصحيح مسار `AuthoritativeReferenceData.ts`:** المسار الخاطئ `src/engine/cfd3d/benchmarks/AuthoritativeReferenceData.ts` غير موجود (`false`)؛ المسار المعتمد الفعلي هو `src/engine/benchmark/cfd/AuthoritativeReferenceData.ts` (`true`, `SHA-256: 6a8672...`).
- لا توجد أي ملفات مؤقتة `/tmp/m009_*` متبقية.

---

## P1 — السبب الجذري لتجاوز ضغط الركود في NACA 0012

### القياسات على المحلّل غير المعدّل
| الحالة | `CL` | `CD` | `maxCpStatic` | `maxCpTotal` | ملاحظة |
|---|---:|---:|---:|---:|---|
| `24x16 AoA=10° FOU` | 0.9241 | 0.1867 | 1.5070 | 1.8439 | 9 خلايا `Cp_s > 1`, 198 `Cp_t > 1` |
| `24x52 AoA=10° FOU` | 0.9897 | 0.1918 | 1.5486 | 2.1582 | 11 خلية `Cp_s > 1`, 694 `Cp_t > 1` |
| `48x16 AoA=10° FOU` | 0.9398 | 0.1383 | 1.3036 | 2.1239 | 7 خلايا `Cp_s > 1`, 358 `Cp_t > 1` |
| `48x32 AoA=10° FOU` | 0.9784 | 0.1377 | 1.2105 | 2.1152 | 9 خلايا `Cp_s > 1`, 730 `Cp_t > 1` |
| `96x32 AoA=10° FOU` | 24.51 | — | 1773.6 | — | **تباعد** (`momRes=16.8`, `velClamped=0`) |
| `48x16 AoA=0° FOU` | — | 0.0360 | 1.0830 | 1.5684 | `momLinf=5.46e-9`, 6 خلايا `Cp_s > 1` |
| `24x16 AoA=10° LAMINAR Re=6e6` | — | — | 1.4511 | 1.6667 | يؤكد عدم مسؤولية نموذج الاضطراب |
| `24x16 AoA=10° WALL_SLIP LAMINAR` | — | — | 1.4395 | 1.6546 | يؤكد عدم مسؤولية قص الجدار |
| `BFS_ORTHO_336` (شاهد تحكم) | — | — | 0.0610 | 0.8822 | سليم (`<= 1.0`) |

### الفرضيات المستبعدة
استُبعدت جميع الفرضيات التالية باختبارات عزل حية (أثر طفيف أو معدوم): استيفاء ضغط الوجه الموزون (`1.5366 / 1.9623`)، `Rhie-Chow d_f=V_avg/aP` (`1.4964 / 1.8266`)، إسقاط `e_PN` (`1.5478 / 1.9399`)، استيفاء الضغط الجداري الخطي (`1.5038 / 1.8337`)، `aP` غير المسترخى (`1.0784 / 1.5444`)، تدرج الضغط `Least-Squares` (`1.0678 / 1.5379`)، تصحيح الضغط غير المتعامد (`1.1895 / 1.6104`)، تطبيع القوى، ضغط المرجع البعيد (`inlet Cp ∈ [-0.015, +0.022]`)، نموذج الاضطراب، وعدم التماثل عند `AoA=10°`.

### السبب الجذري المثبت (عزل أحادي العامل)
- **السبب الرئيسي (`DEF-M009-P1-FOU-STAGNATION` — `CONFIRMED_DEFECT`):** مخطط `FIRST_ORDER_UPWIND` (`Fvm3DNavierStokesSolver.ts:1515-1516`) عبر الأشعة الشعاعية الممطوطة (`g_eff=1.739`) يحقن تباطؤاً زخمياً زائفاً (`+73%` فوق الفروق المركزية عند `48x16 AoA=0 j=1`: `u[2]-u[1]=0.0659` مقابل `u[1]-u[0]=0.0100` و`CD=0.0380`). يضطر معادل بواسون للضغط لتوليد تدرج عكسي مفرط (`Cp_static > 1.0`) مع بقاء `|V|` مرتفعاً فيقفز `Cp_total` إلى `1.57–2.16`.
  - **إثبات رتيب على `48x16 AoA=0°`:** رفع وزن الفروق المركزية `beta`: `0 (FOU) → 0.5 → 0.75 → 0.85` خفض `maxCpS` رتيباً `1.0830 → 0.9501 → 0.8865 → 0.8605` (إزالة تامة لخلايا `Cp_s > 1`: `6 → 0`)، وخفض `maxCpT` `1.5684 → 1.3638 → 1.2140 → 1.1340`، وخفض `CD` `0.0360 → 0.0232 → 0.0165 → 0.0138`.
  - عند `48x16 AoA=10°`: `FOU → CD (beta=0.5)` خفض `maxCpS` من `1.3058` إلى `0.9782` (`nSGt1: 7 → 0`) و`maxCpT` من `2.1228` إلى `1.6625`.
- **أسباب ثانوية:** (أ) تثبيت `beta=0.5` غير الموزون بالمسافة في `Fvm3DNavierStokesSolver.ts:1576`، مع أن `beta=1.0` غير الموزون يسبب تذبذبات زوجية-فردية (`24x16: maxCpT=6.9602`) و`Van Leer TVD` يعود إلى `FOU` عند نقطة الركود (`48x16 AoA=0: 1.2029/1.6464`)؛ (ب) خشونة شبكة الحافة الأمامية عند 24 لوحاً (`y=±0.0115`, `non-orth=39.87°` حول `r_LE=0.0158`)؛ (ج) غياب تصحيح `Majumdar` في `Rhie-Chow` مما يجعل الحل المتقارب يعتمد على `alpha_u` (`0.8 → 1.4125`, `0.5 → 1.5072`, `0.2 → 1.6903`).

---

## P2 — السبب الجذري لانفجار `SST + TVD` (`omega = 2.41e66`)

### التسلسل الزمني الدقيق للانهيار (`NACA 0012 24x16`, `Re=6e6`, `AoA=10°`, `Uinf=1.0`)
1. **التكرار 5 (أول قصّ سالب لـ `k`):** الخلايا `[11,1]` (`cid=36`, `rawK=-2.425e-4`, `bK=-7.201e-7`) و`[12,1]` (`cid=37`, `rawK=-3.902e-4`, `bK=-8.812e-7`) تُنتج قيماً سالبة تُقصّ بصمت إلى `1e-10` في `Fvm3DNavierStokesSolver.ts:1265`.
2. **التكرار 8 (`cid=37`):** `k=1e-10`, `omega=207.33`, `CD=985.06`, `srcOmVol=0.0088394`, بينما تدفق `TVD` المؤجّل `tvdNonOrthRhsU=-0.17349` يجرّ `oRhs` إلى `-0.0043328` (`gsSolEst=97.875`).
3. **التكرار 9 (أول انهيار سالب لـ `omega`):** `tvdNonOrthRhsU=-0.20967` يفوق `srcOmVol=+0.023323` بنحو `9×`، فيصبح `oRhs=-0.13354` و`gsSolEst=-17.639`، ويُقصّ بصمت إلى **`1e-10`** عند `Fvm3DNavierStokesSolver.ts:1266`.
4. **التكرار 10 (انفجار 22 مرتبة عشرية في خطوة واحدة):** بسبب دخول `omega=1e-10` في مقام حد الانتشار المتقاطع `CD = 2(1-F1)ρσ_ω2(∇k·∇ω)/max(ω,1e-10)`، يقفز `CD` إلى **`1.7013e+14`**، فيقفز `srcOmVol` إلى **`1.5267e+9`** و`gsSolEst` إلى **`1.6142e+12`**!
5. **التكرار 11 → 150:** يغذي استرخاء باتانكار الضمني (`relaxAdd = ap * omega_prev = 2.3715e+18`, `uDiag = 1.4692e+6`) القيمة المتفجرة وينشرها `TVD` عبر `[13,1]` (`1.677e+11`) وصولاً عند التكرار 150 إلى `omegaMax = 2.4081e+66`, `omPde = 3.9833e+64`, `kPde = 2.6561e+53`, `kAtFloor = 354/400`, `omAtFloor = 73/400`, **`turbulenceClamped = 46,509`**.
- (ملاحظة تأكيدية: عند إعادة الاختبار بسرعة `Uinf=87.6` انهار بنفس الآلية وتوقف بـ `FAILED` عند التكرار 123 مع `kPde=2.5681e63`, `omPde=6.0581e55`.)

### إثبات السبب الجذري (`OFAT`)
| التجربة | `omMax` | `omPde` | `kAtFloor` | النتيجة |
|---|---:|---:|---:|---|
| `BASE_TVD` | `2.41e+66` | `3.98e+64` | 354/400 | انفجار |
| `MOM_TVD_SCALAR_FOU` | `1410` | `1.14e-5` | **0/400** | **لا انفجار** |
| `MOM_FOU_SCALAR_TVD` | `2.60e+41` | `2.60e+40` | 343/400 | انفجار |
| `SCALAR_TVD_NO_NONORTH` | `2.41e+66` | — | — | الانتشار غير المتعامد ليس السبب |
| `SCALAR_TVD_PATANKAR_FULL` | **`1490`** | **`3.95e-5`** | **7/400** | **خفض `63` مرتبة عشرية** |

**الاستنتاج:** عيب مؤكد (`DEF-M009-P2-TVD-NON-PATANKAR-POS`) في `ScalarTransportDiscretizer.ts:745-750` حيث يُطرح `deltaF` صراحةً من `b[upwindId]` دون خطية باتانكار الموجبة رغم تفعيل `requireNonNegativeScalar`/`requireStrictlyPositiveScalar`، مما يكسر مصفوفة `M` ويسمح بقصّ صامت يغذّي انفجار `CD_kω`.

---

## P3 — تدقيق سلامة حالات الإنهاء في المحلّل

- **ثغرة كشف التباعد (`Fvm3DNavierStokesSolver.ts:2499`):** يتحقق فقط من `maxUnclampedV > 100*Uref` و`|P| > 1e7`؛ لذلك خرجت حالة `BASE_TVD` (`omega=2.41e66`, `omPde=3.98e64`, `maxUnclampedV=1.4123`, `P ∈ [-1.19, +0.91]`) بـ `terminationReason = 'MAX_ITERATIONS_REACHED'` لا `'DIVERGED'`.
- **تضليل بقايا الحل الخطي:** أبلغ `Gauss-Seidel` عن `kSolveConverged = true` و`omegaSolveConverged = true` (`kLin=1.24e-22`, `omLin=2.40e-71`) نتيجة التطبيع مقابل `rhsNorm ~ 1e80`.
- **التباس `numericalStatus = 'INVALID'`:** أعادت `BASE_TVD` الحالة `'INVALID'` **فقط لأن `mesh.ogridReport.accepted === false`** (`lines 2756, 317`) وليس بسبب انفجار `omega`. والدليل المضاد: (أ) حالة `FOU 24x16` المتقاربة (`converged=true`, `terminationReason=CONVERGED`, `momLinf=2.49e-6`) أُعطيت أيضاً `INVALID`؛ (ب) استدعاء `computeCanonicalNumericalStatus` مع `meshValid=true` لنفس أرقام `BASE_TVD` يعيد **`'SENSITIVE'`**!
- **نواقص التعداد (`Enums`):** لا يوجد `STAGNATED` في `terminationReason` أو `numericalStatus`؛ `INVALID` غائب عن `terminationReason`؛ `NOT_PROVEN` مستوى تأهيل خارج المحلّل؛ كما أن `wallTreatmentEvidence.compatible = false` لا يمنع `CONVERGED` أو `STABLE`.

---

## P4 وP5 — أدلة البدائل لـ `P0-2B` و`WSC-2` (تصميم موثّق تشغيلياً — غير ملتزم)

### `P0-2B` (`TEST_DEFECT`)
- إبقاء `ny=6` ثابتاً عند تكبير `farFieldRadius: 8 → 32` أبعد مركز الخلية الخارجية `4.21×` (`dS=2.2002 m → dL=9.2590 m`)، فخلط بين الاضمحلال الفيزيائي `ω(s)=ω_in/(1+β₂ω_in s/U_∞)` (`60.61 → 18.03`, نسبة `0.297`) وثبات شرط المدخل (`relDiffOm = 25.40% > 20%`).
- **الإثبات الحي للبديل:**
  - قناة `4×` متطابقة `dx` (`L=8, nx=16` مقابل `L=32, nx=64`): **`relOm = 1.338e-14`**, **`relNut = 8.658e-14`**.
  - شبكة O-grid مطابقة لسماكة الطبقة الشعاعية الخارجية (`R=8, ny=6, dS=2.2002` مقابل `R=32, ny=42, dL=2.1198`): **`relOm = 0.1794 < 0.20`**, **`relNut = 0.0178 < 0.05`**, **`nutL/mu = 7.811 < 25`**.

### `WSC-2` (`TEST_DEFECT`)
- الاختبار الأصلي خلط بين طولين (`L=2` و`L=10`) وتفاوتين (`momTol=1e-4` و`5e-5`)؛ فازداد `momLinf` (`2.563e-6 → 6.064e-6 → 1.289e-5`) وجرّ معه `tkeErr` للأعلى (`3.485e-6 → 1.701e-4 → 2.291e-4`) رغم أن تكافؤ قوى القص `parity1 = 0`, `parity2 = 0`.
- **الإثبات الحي للبديل (`L=10.0, momTol=1e-8, contTol=1e-8`):**
  - `10x4`: `iters=83`, `momLinf=8.61e-9`, `kPde=7.66e-8`, `omPde=1.89e-10`, `tkeErr=2.23e-8`, `Cd=0.010396`, `uMaxExit=2.1792`.
  - `20x8`: `iters=108`, `momLinf=1.70e-9`, `kPde=2.30e-8`, `omPde=2.87e-11`, `tkeErr=1.19e-7`, `Cd=0.010613`, `uMaxExit=2.1885`.
  - `40x16`: `iters=173`, `momLinf=2.61e-9`, `kPde=2.42e-8`, `omPde=4.04e-11`, `tkeErr=1.60e-7`, `Cd=0.010765`, `uMaxExit=2.2003`.
  - عند دقة `1e-8` يصل `tkeErr` إلى أرضية المعالجة اللاحقة `O(1e-7)`، لذا يجب التحقق من `kPde < 1e-6`, `omPde < 1e-8`, `tkeErr < 1e-5`, تكافؤ القوى `< 1e-12`، وتقارب `Cd` و`uMaxExit` رتيباً.

---

## P6 — مصفوفة الأسباب الجذرية النهائية

| المعرّف | التصنيف | الشدة | الملف / السطر | الأثر |
|---|---|---|---|---|
| `DEF-M009-P1-FOU-STAGNATION` | `CONFIRMED_DEFECT` | `CRITICAL` | `Fvm3DNavierStokesSolver.ts:1515-1516` | تجاوز `Cp_total=1.57–2.16` وتضخم `CD` `11–16×` |
| `DEF-M009-P1-CD-BLEND-AND-RC-RELAXATION` | `CONFIRMED_DEFECT` | `HIGH` | `Fvm3DNavierStokesSolver.ts:1565,1575-1580` | انتشار زائف متبقٍ واعتماد الحل على `alpha_u` |
| `MESH-M009-P1-NACA-LE-RESOLUTION` | `MESH_LIMITATION` | `HIGH` | `AirfoilMeshGenerator.ts:204-249` | لا تعامد عند الحافة الأمامية وتباعد `96x32` |
| `DEF-M009-P2-TVD-NON-PATANKAR-POS` | `CONFIRMED_DEFECT` | `CRITICAL` | `ScalarTransportDiscretizer.ts:745-750` + `Fvm3DNavierStokesSolver.ts:1265-1266` | انفجار `omega=2.41e66` تحت `SST + TVD` |
| `DEF-M009-P3-TERMINAL-STATE-BLINDSPOT` | `CONFIRMED_DEFECT` | `HIGH` | `Fvm3DNavierStokesSolver.ts:290-338,2499,2750-2756` | إخفاء انفجار `omega` تحت `MAX_ITERATIONS_REACHED` / `SENSITIVE` |
| `TEST-M009-P4-P0-2B-CONFOUNDED-DECAY` | `TEST_DEFECT` | `MEDIUM` | `Phase4CfdConvergenceProvenanceRemediation001.test.ts:460-532` | فشل كاذب نتيجة خلط الاضمحلال الفيزيائي بحجم المجال |
| `TEST-M009-P5-WSC2-CONFOUNDED-REFINEMENT` | `TEST_DEFECT` | `MEDIUM` | `Phase4SstWallShearCoupling001.test.ts:213-339` | فشل كاذب نتيجة خلط `L/H` والتفاوت مع دقة الشبكة |
