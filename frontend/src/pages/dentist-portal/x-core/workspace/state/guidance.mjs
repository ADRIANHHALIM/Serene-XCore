import { archObject, assessImplant } from './plan.mjs';

/**
 * What this case still needs, read from the work itself. Nothing is asked for before
 * it matters: an untouched scan has an empty list, and no order is imposed. Each entry
 * carries the action that settles it.
 */
export function openMatters(state) {
  const { objects, proposal, volume, localPlan } = state;
  const matters = [];
  const implants = objects.filter((o) => o.kind === 'implant');
  const nerves = objects.filter((o) => o.kind === 'nerve');
  const planning = implants.length > 0 || nerves.length > 0;

  if (volume.flat && !volume.scale && (planning || objects.some((o) => o.kind === 'distance'))) {
    matters.push({ id: 'scale', about: null, text: 'noScaleYet', actions: ['calibrate'] });
  }
  if (localPlan) matters.push({ id: 'local', about: null, text: 'localPlan', count: localPlan.length, actions: ['adoptLocalPlan'] });
  if (!volume.flat && !archObject(state) && proposal && (state.layout !== 'mpr' || planning)) {
    matters.push({ id: 'arch', about: null, text: 'archProposed', actions: ['acceptArch'] });
  }
  nerves.forEach((nerve) => {
    if (nerve.points.length < 2) matters.push({ id: `${nerve.id}-short`, about: nerve.id, text: 'nerveOnePoint', actions: [] });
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
  const rank = { fail: 0, open: 1 };
  return matters.sort((a, b) => (rank[a.tone] ?? 1) - (rank[b.tone] ?? 1));
}
