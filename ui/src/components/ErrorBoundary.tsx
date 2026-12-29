import { Component, type ReactNode } from 'react'
import { t } from '../i18n'

export class ErrorBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }

  static getDerivedStateFromError = () => ({ broken: true })

  componentDidCatch(error: unknown) {
    reportError(error)
  }

  render() {
    if (!this.state.broken) return this.props.children
    return (
      <div className="empty" role="alert">
        <div className="empty-body">
          <p>{t('Dispatch couldn’t show this window.')}</p>
          <button className="primary" autoFocus onClick={() => this.setState({ broken: false })}>
            {t('Try again')}
          </button>
        </div>
      </div>
    )
  }
}
