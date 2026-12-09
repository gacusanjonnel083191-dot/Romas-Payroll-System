const READ_ACTIONS = new Set(['staff-list', 'staff-retail-invoices', 'staff-get', 'staff-forecast','staff-chat-badge'])

export function canPerformStaffAction(accessLevel, action) {
  return accessLevel === 'full' || (accessLevel === 'view' && READ_ACTIONS.has(action))
}
