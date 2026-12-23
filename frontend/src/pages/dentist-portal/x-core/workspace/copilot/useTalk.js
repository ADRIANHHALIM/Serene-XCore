import { useEffect, useMemo, useSyncExternalStore } from 'react';

/** The conversation as a panel shows it, with the model and the depth this person chose. */
export default function useTalk(talk, { copilot, copilotModel, copilotEffort }) {
  const { offer, turns, written } = useSyncExternalStore(talk.subscribe, talk.get);
  useEffect(() => { if (copilot) talk.meet(); }, [copilot, talk]);
  const model = offer && (offer.models.find(({ id }) => id === copilotModel) || offer.models.find(({ id }) => id === offer.model) || offer.models[0]);
  const effort = model && [copilotEffort, offer.effort, model.efforts.at(-1)].find((one) => model.efforts.includes(one));
  const busy = turns.at(-1)?.status === 'working';
  return useMemo(() => {
    const choice = model ? { model: model.id, effort } : {};
    return { ...talk, turns, written, busy, models: offer?.models || [], model, effort, send: (question) => talk.send(question, [], choice), sendWritten: () => talk.sendWritten(choice) };
  }, [busy, effort, model, offer, talk, turns, written]);
}
