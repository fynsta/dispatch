import { describe, expect, it } from 'vitest'
import { passwordStore } from './keyring.ts'

const store = (env, { argv = ['dispatch'], service = true } = {}) => passwordStore({ env, argv, secretService: () => service })

describe('passwordStore', () => {
  it('asks for the Secret Service on a desktop Electron doesn’t know, where one runs', () => {
    expect(store({ XDG_CURRENT_DESKTOP: 'Hyprland' })).toBe('gnome-libsecret')
    expect(store({})).toBe('gnome-libsecret')
    expect(store({ XDG_CURRENT_DESKTOP: 'Hyprland' }, { service: false })).toBeNull()
  })

  it('leaves KDE its KWallet, and a store picked by hand as picked', () => {
    expect(store({ XDG_CURRENT_DESKTOP: 'KDE' })).toBeNull()
    expect(store({ KDE_SESSION_VERSION: '6' })).toBeNull()
    expect(store({ XDG_CURRENT_DESKTOP: 'Hyprland' }, { argv: ['dispatch', '--password-store=basic'] })).toBeNull()
  })
})
