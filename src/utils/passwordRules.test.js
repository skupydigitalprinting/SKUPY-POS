import test from 'node:test'
import assert from 'node:assert/strict'
import { validNewPassword, validStaffPin, validManagedPassword } from './passwordRules.js'

test('PINs preserve leading zeros and are only an option for managed accounts', () => {
  for (const input of ['12345', '12345a', 'abcdef123456', ' 123456', '123456\n', '0'.repeat(73), null, 123456]) {
    assert.equal(validStaffPin(input), false)
  }
  for (const pin of ['001234', '1234567', '0'.repeat(72)]) {
    assert.equal(validStaffPin(pin), true)
    assert.equal(validManagedPassword(pin), true)
  }
  assert.equal(validNewPassword('001234'), false)
  assert.equal(validManagedPassword('existing-long-password'), true)
})

test('new passwords require 12 Unicode characters and fit Auth 72-byte limit', () => {
  assert.equal(validNewPassword('a'.repeat(11)), false)
  assert.equal(validNewPassword('a'.repeat(12)), true)
  assert.equal(validNewPassword('a'.repeat(72)), true)
  assert.equal(validNewPassword('a'.repeat(73)), false)
  assert.equal(validNewPassword('\u{1f511}'.repeat(12)), true)
  assert.equal(validNewPassword('\u{1f511}'.repeat(19)), false)
  assert.equal(validNewPassword('\u{1f511}'.repeat(6)), false)
  assert.equal(validNewPassword('\u00e9'.repeat(36)), true)
  assert.equal(validNewPassword('\u00e9'.repeat(37)), false)
})
