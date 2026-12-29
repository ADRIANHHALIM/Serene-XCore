import { archObject, assessImplant } from './plan.mjs';

/**
 * The one thing on this screen that is asked for next. Only its key is filled, so what to
 * press is never a choice between two; the report is it whenever nothing comes before.
 */
export function mainAction(state, { readOnly = false, canPlan = !readOnly, approval = null } = {}) {
  const { objects, selectedId, layout, volume } = state;
  const has = (kind) => objects.some((object) => object.kind === kind);
  if (state.calibrating) return 'scale';
  if (canPlan && objects.find(({ id, kind }) => id === selectedId && kind === 'nerve')?.unchecked?.length) return 'nerve';
  if (state.panel === 'approval' && approval) {
    const { role, submission } = approval;
    if (role === 'supervisor' ? submission?.status === 'pending' : !submission || submission.status === 'revision_requested') return 'approval';
  }
  if (readOnly || volume.flat) return 'report';
  if (layout === 'tmj' && !has('joint')) return 'joint';
  return ['arch', 'implant'].includes(layout) && canPlan && !has('implant') ? 'implant' : 'report';
}

/**
 * What this case still needs, read from the work itself. Nothing is asked for before
 * it matters: an untouched scan has an empty list, and no order is imposed. Each entry
 * carries the action that settles it.
 */
export function openMatters(state, { bare = false, comparing = false } = {}) {
  const { objects, proposal, volume, localPlan } = state;
  const matters = [];
  const implants = objects.filter((o) => o.kind === 'implant');
  const nerves = objects.filter((o) => o.kind === 'nerve');
  const planning = implants.length > 0 || nerves.length > 0;

  // Pixels and percentages are honest without a scale; only a plan cannot do without one.
  if (volume.flat && !volume.scale && planning) {
    matters.push({ id: 'scale', about: null, text: 'noScaleYet', actions: ['calibrate'] });
  }
  if (localPlan) matters.push({ id: 'local', about: null, text: 'localPlan', count: localPlan.length, actions: ['adoptLocalPlan'] });
  if (!volume.flat && !archObject(state) && proposal && (!['mpr', 'tmj'].includes(state.layout) || planning)) {
    const visible = !comparing && ['arch', 'implant'].includes(state.layout) && (!state.maximized || state.maximized === 'axial');
    matters.push({ id: 'arch', about: null, text: 'archProposed', actions: bare ? [] : [visible ? 'acceptArch' : 'reviewArch'] });
  }
  nerves.forEach((nerve) => {
    if (nerve.points.length < 2) matters.push({ id: `${nerve.id}-short`, about: nerve.id, text: 'nerveOnePoint', side: nerve.side, actions: [] });
    else if (nerve.unchecked?.length) {
      matters.push({ id: `${nerve.id}-unchecked`, about: nerve.id, text: 'nerveUnchecked', count: nerve.unchecked.length, side: nerve.side, actions: ['nextNervePoint'], nerveId: nerve.id });
    }
  });
  implants.forEach((implant) => {
    const { checks, jaw } = assessImplant(state, implant);
    checks.filter(({ verdict, reason }) => (verdict === 'fail' || verdict === 'open') && reason !== 'noScale').forEach((check) => {
      matters.push({
        id: `${implant.id}-${check.id}`, about: implant.id, tone: check.verdict, implant, jaw, side: check.side, value: check.value,
        text: check.verdict === 'fail' ? `implantFail_${check.id}` : check.reason,
        actions: { nerveMissing: ['traceNerve'], nerveShort: ['traceNerve'], byEye: ['showImplant'] }[check.reason] || ['showImplant'],
      });
    });
  });
  objects.filter((o) => o.kind === 'segment' && !o.checked).forEach((segment) => matters.push({ id: `${segment.id}-edge`, about: segment.id, segment, text: 'segmentUnchecked', actions: [] }));
  objects.filter((o) => o.kind === 'joint' && !o.checked).forEach((joint) => matters.push({ id: `${joint.id}-axis`, about: joint.id, joint, text: 'jointUnchecked', actions: [] }));
  // Broken limits first, then what is not assessed, then what only makes the work nicer.
  const rank = ({ tone, id }) => { if (tone === 'fail') return 0; return id === 'arch' || id === 'local' ? 2 : 1; };
  return matters.sort((a, b) => rank(a) - rank(b));
}
