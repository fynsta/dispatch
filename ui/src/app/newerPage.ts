import { t } from '../i18n'
import type { Toasting } from '../toast'

const scriptShown = () => document.querySelector('script[type="module"][src]')?.getAttribute('src')

async function servesAnotherScript() {
  const script = scriptShown()
  if (!script) return false
  const page = await fetch(location.pathname, { cache: 'no-store' })
  return page.ok && !(await page.text()).includes(script)
}

export async function offerNewerPage(offer: Toasting['offer']) {
  if (await servesAnotherScript().catch(() => false)) offer(t('Dispatch was updated.'), { label: t('Reload'), run: () => location.reload() })
}
