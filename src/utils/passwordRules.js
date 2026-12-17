export function validNewPassword(value) {
  return typeof value === 'string' && Array.from(value).length >= 12 &&
    new TextEncoder().encode(value).byteLength <= 72
}

export function validStaffPin(value) {
  return typeof value === 'string' && /^[0-9]{6,72}$/.test(value)
}

// Keep existing long passwords working for staff resets and older POS clients.
export function validManagedPassword(value) {
  return validStaffPin(value) || validNewPassword(value)
}
