let _partyChars = [];

export function setDashboardPartyChars(chars = []) {
  _partyChars = Array.isArray(chars) ? chars : [];
}

export function getDashboardPartyChars() {
  return _partyChars;
}
