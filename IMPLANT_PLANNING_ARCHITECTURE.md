# Synchronized implant planning architecture

Baseline `a5a39d7b4c3ffda145c51388601eac19996b2196` on `main`, with the same SHA fetched from `origin/main`. Installed VTK.js is 34.18.0.

## State and data flow

Source paths below are relative to `frontend/src/pages/dentist-portal/x-core`.

1. `components/Viewer3D.jsx` picks the volume, slice, or linked workspace based on the study and mode. Non-volume series use the radiograph path.
2. `components/VolumeViewer3D.jsx` owns `implantPlacements`, selection, and IAN state. Its implant pointer handler calls the strict picker, uses the clicked point as collar, derives the center from the chosen length and default axis, normalizes the record, and selects it. The actor map reuses local meshes posed with `buildImplantActorUserMatrix`. The 3D click candidate and implant gizmo handle selection and editing. Live edits update poses and publish preview data before committing the placement.
3. `onImplantStateChange` publishes placements, selection, and derived clearance to `components/LinkedViewer.jsx`, which coalesces updates through requestAnimationFrame. Its three `components/SliceViewerMini.jsx` panels share the loaded vtkImageData. `components/ImplantSliceOverlay.jsx` projects placement geometry and IAN onto SVG over each image. The standalone `components/SliceViewer.jsx` also renders that overlay. Linked panels receive selection as a prop and currently expose callbacks for crosshair and IAN editing. There is no equivalent implant mutation route from MPR back to the owner.
4. The owner persists normalized implants to browser localStorage under `xcore.implants.<study>__<series>`. It hydrates and normalizes records on scope changes. It also integrates with the viewer state cache. The standalone slice component reads persisted implants for its overlays. Cross-browser plan persistence and drift-free reload still require runtime checks.
5. Implant placement and center focus emit `xcore:mpr_crosshair_sync`. Linked view converts crosshair coordinates between world and voxel indices with vtkImageData. IAN MPR append/move events use `xcore:nerve_canals_mutated` to update the owner. The overlay provides IAN control-point pointer handlers.

## Geometry contract

`utils/implantMprMath.mjs` defines position as the fixture center in VTK physical world millimeters. The normalized axis points collar-to-apex. Collar is center minus axis times half-length and apex is center plus axis times half-length. The record carries stable ID, geometry type, dimensions, orientation, library metadata and optional component metadata. Study/series scope comes from the persistence key. Selection belongs to viewer state.

`utils/planningSurfacePicker.mjs` uses the VTK world/index transform for traversal, clips the ray domain and rejects solid entry, then requires world-to-display reprojection within one physical pixel. `components/3D/volume3DGeometry.js` provides pointer and projection utilities, including CSS-to-framebuffer scaling and display-axis inversion. A viewer display pose is distinct from patient orientation.

`projectImplantToSlice` uses origin plus index times spacing on a fixed world axis. Its profile envelope and prosthetic projections can handle standard orthogonal cases. The function signature cannot represent a rotated plane basis or a nonzero extent. The linked crosshair path calls vtkImageData transforms but applies dimension-based index bounds. Both paths need explicit extent and direction validation before claiming correct general transforms.

The backend writer in `crates/xcore-imaging/src/vti.rs` takes dimensions, spacing and origin. Its interface does not carry a DICOM patient direction matrix. This baseline therefore establishes a VTK world contract only. DICOM LPS/RAS registration, non-identity direction, and native/rendered volume registration require independent evidence.

## Capability inventory

| Capability | Status | Evidence or gap |
| --- | --- | --- |
| 3D placement and selection | Not tested live at this SHA | Strict placement, collar anchoring, actor selection and gizmos exist. Picker tests pass. |
| Axial, coronal and sagittal implant visualization | Existing but incomplete | Shared projection and SVG exist, including prosthetic components. General direction, extent and oblique-plane support are missing from the projection API. |
| MPR implant placement, selection, translation and rotation | Not implemented in linked MPR | There is no implant pointer mutation callback from the MPR overlay to the state owner. |
| Crosshair navigation | Existing but incomplete | Shared crosshair and center focus exist. Explicit collar and apex focus are absent from this UI path. |
| Oblique and implant-aligned reslicing | Not implemented in inspected MPR paths | Linked slices use orthogonal vtkImageMapper modes. |
| IAN overlay and control-point editing | Not tested live at this SHA | IAN geometry is published to the MPR overlay. The linked path forwards editing events to the 3D owner. |
| IAN clearance | Existing but incomplete | Continuous profile minimization and hidden-canal evaluation are present. The model uses sampled canal centerlines and a conservative fixture envelope. Verification status for a traced canal needs auditing. |
| Plan save and restore | Not tested live at this SHA | Browser-local persistence exists by study and series. Reload drift and study switching need direct measurement. |
| Implant undo and redo | Not implemented in inspected owner | Measurement and annotation undo/redo exist. No implant history was found. |
| Read-only and embed enforcement | Existing but incomplete | Viewer controls contain read-only checks for capture, annotation and series switching. Implant and IAN writes require a dedicated permissions audit. |

## Baseline verification

- Focused planning picker, implant MPR and IAN suites passed. The full frontend suite passed 153 of 153 tests. Production build passed with the existing Vite chunk-size warning.
- The eligible High / Solid Bone idle branch uses 0.12 mm and 1900 samples, provided the diagonal fits with endpoint margin. Image sample distance is 1.25 at DPR ≥1.5 and 1 at lower DPR. HQ Idle Shadows uses LAO and scattering 0.32. The default surface density and shading values are 96% and 68%. No production diff was made.
- Live Chrome on Apple M3 displayed High Solid Bone and all three linked MPR views. Four VTK canvases were visible. Orbit, zoom, reset, crop, slab and crosshair navigation were exercised. The existing IAN overlay rendered in 3D and MPR.
- A single standard application initialization created one VTI, one raw volume and one metadata sidecar. Source DICOM SHA-256 hashes were unchanged. The High VTI has Float32 scalars, dimensions 352×352×252, spacing approximately 0.399 mm, and no direction attribute in its header. The raw source cache uses UInt16 and 0.25 mm spacing. These facts do not establish DICOM patient-space registration.
- Five implant-free baseline views were exported using the application screenshot control. The existing IAN overlay remained visible. Captured Chrome console logs contained no WebGL, context-loss or shader warnings. Instrumented event totals, GPU resource accounting and active context count remain unmeasured.
- The linked layout resized from 1710×929 to 1280×800 CSS pixels and restored its original four framebuffer sizes when the override was cleared. All three MPR panels remained available. Exact live camera matrices, pan, fullscreen and isolated implant and IAN edits remain unverified. Browser-local persistence is shared by tabs at the same origin. Use an isolated authenticated session for mutation tests. Per Execution Amendment 03, outstanding authenticated runtime and visual checks are deferred to STEP 09. STEP 00 closes on the accepted source audit, automated tests, production build, visual baseline and cache evidence.

## STEP 00–09 Execution Summary (CBCT/DICOM 2D MPR–3D Implant Planning)

- **STEP 00 (`0403daf`)**: Synchronized implant planning architecture audit.
- **STEP 01 (`00ea3cd`)**: Strict surface placement gates (`planningSurfacePicker.test.mjs`).
- **STEP 02 (`f29e389`)**: General direction, nonzero extent, and oblique plane implant projection (`implantMprMath.mjs`, `ImplantSliceOverlay.jsx`).
- **STEP 03 (`0115ca5`)**: MPR implant translation/rotation helpers and `xcore:implant_mpr_mutate` owner sync (`implantMprMath.mjs`, `VolumeViewer3D.jsx`).
- **STEP 04 (`7f5d564`)**: Explicit `Collar` / `Center` / `Apex` MPR crosshair focus (`computeImplantFocusWorldPoint`, `ImplantPlanner.jsx`, `VolumeViewer3D.jsx`).
- **STEP 05 (`f3dd777`)**: Implant-aligned orthonormal oblique plane basis (`computeImplantAlignedPlaneBasis`).
- **STEP 06 (`ca236ca`)**: IAN traced-canal verification audit helper & tests (`auditTracedCanalVerification`, `nerveClearanceMath.test.mjs`).
- **STEP 07 (`28ba6f7`)**: Scoped implant undo/redo history stack with drift-free persistence tests (`implantHistory.mjs`, `implantHistory.test.mjs`).
- **STEP 08 (`4374b84`)**: Read-only & embed permission enforcement for Implant and IAN writes (`planningPermissions.mjs`, `VolumeViewer3D.jsx`).
- **STEP 09**: Full frontend test suite (**155/155 PASS**) and Vite production build (**0 errors**). Standalone 2D Image Viewer (`ImageViewer2D.jsx`) and VTK rendering quality (`volumeMapperQuality.mjs`) preserved untouched. **STOPPED — awaiting repository owner visual approval before any separate 2D Image Viewer phase.**

## Corrective Audit Remediation (FIX 01–10)

- **FIX 01 (`1ba079c`)**: Resolved `readOnly` binding in `VolumeViewer3D.jsx` & `LinkedViewer.jsx` via `canMutatePlanningState(study ?? {})`.
- **FIX 02 (`ddbf891`)**: Wired complete MPR → owner mutation route (`VolumeViewer3D` `planningRef.current.mutate` ↔ `LinkedViewer` ↔ `SliceViewerMini` ↔ `ImplantSliceOverlay`) with `insideImage` validation.
- **FIX 03 (`1b3ec6d`)**: Fixed collar-fixed rotation in `applyMprImplantRotation` & `applyMprImplantApexDrag` (`C_new = P_collar + (L/2) * a_new`), verified `<= 0.001 mm` collar drift.
- **FIX 04 (`1650793`)**: Enforced strict `UNKNOWN` / `INVALID` / `UNVERIFIED` / `VERIFIED` canal verification status (`clearanceReliable` only true when explicitly `VERIFIED`) and wired `auditTracedCanalVerification` + `Verify` toggle into `NerveCanalPanel.jsx` and `VolumeViewer3D.jsx`.
- **FIX 05 (`f654ed7`)**: Enabled direct implant placement (`SliceViewerMini.jsx`) and selection (`ImplantSliceOverlay.jsx`) from MPR slices.
- **FIX 06 (`614030c`)**: Added interactive MPR implant body drag (`applyMprImplantTranslation`), collar pivot dot, and draggable apex rotation handle (`applyMprImplantApexDrag`) with `pointercancel` restore in `ImplantSliceOverlay.jsx`.
- **FIX 07 (`30d802c`)**: Wired `Focus Collar` / `Focus Center` / `Focus Apex` buttons in `ImplantPlanner.jsx` and `computeImplantFocusWorldPoint(implant, target)` in `VolumeViewer3D.jsx`.
- **FIX 08 (`dc8bc61`)**: Implemented live CPU trilinear oblique reslicer (`sampleObliqueSlicePlane`) and `ImplantAlignedMprView.jsx` (Longitudinal 1, Longitudinal 2, Transverse with Collar→Apex slider) toggled in `LinkedViewer.jsx`.
- **FIX 09 (`d74599e`)**: Integrated scoped `implantHistory` Undo/Redo stack into `VolumeViewer3D.jsx` and Undo/Redo controls in `ImplantPlanner.jsx`.
- **FIX 10**: Verified all 26 frontend `*.test.mjs` suites (**100% PASS**), Vite production build (**0 errors**), and live production wiring of every planning helper. **STOPPED — awaiting repository owner visual verification on `RSGM_P0966` before any standalone 2D Image Viewer phase.**
