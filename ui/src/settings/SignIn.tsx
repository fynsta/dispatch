import { useState, type FormEvent } from 'react'
import { call } from '../api'
import { t } from '../i18n'
import { useWork } from '../useWork'
import { WHERE_THE_TOKEN_IS } from './ServerSettings'
import { WelcomeStart } from './Welcome'

export function SignIn() {
  const [token, setToken] = useState('')
  const { busy, error, run } = useWork(() => location.reload())
  const submit = (e: FormEvent) => (e.preventDefault(), run(() => call('POST /api/sign-in', { token: token.trim() })))
  return (
    <div className="app">
      <div className="scrim welcome">
        <div className="sheet">
          <WelcomeStart
            field={{
              type: 'password',
              autoComplete: 'current-password',
              spellCheck: false,
              'aria-label': t('This server’s token'),
              placeholder: t('This server’s token'),
              value: token,
              onChange: (e) => setToken(e.target.value),
            }}
            action={t('Sign in')}
            working={t('Signing in…')}
            busy={busy}
            ready={Boolean(token.trim())}
            onSubmit={submit}
          >
            {error && <div className="error sign-in-error" role="alert">{error}</div>}
            <p className="muted small sign-in-hint">{t(WHERE_THE_TOKEN_IS)}</p>
          </WelcomeStart>
        </div>
      </div>
    </div>
  )
}
