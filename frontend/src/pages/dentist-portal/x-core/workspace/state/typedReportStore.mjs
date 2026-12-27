// In-memory typed clinical report draft store (never persisted to browser storage).
const typed = new Map();

export const typedFor = (study) => typed.get(study.id) || null;
export const keepTyped = (study, words) => { typed.set(study.id, words); };
export const clearTyped = () => { typed.clear(); };
