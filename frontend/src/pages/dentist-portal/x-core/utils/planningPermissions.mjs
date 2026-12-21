export const canMutatePlanningState = ({ readOnly = false, embedPermissions = null } = {}) => {
  if (readOnly) return false;
  if (embedPermissions && embedPermissions.canAnnotate === false) return false;
  return true;
};
