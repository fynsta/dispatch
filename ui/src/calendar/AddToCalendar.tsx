import { useState } from 'react'
import { Confirm } from '../components/Confirm'
import { t } from '../i18n'

export function AddToCalendar({ gmailAdds, label = t('Add to calendar'), onAdd }: { gmailAdds?: string; label?: string; onAdd: () => void }) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <button type="button" className="ghost" onClick={() => (gmailAdds && Date.parse(gmailAdds) > Date.now() ? setAsking(true) : onAdd())}>
        {label}
      </button>
      {asking && <Confirm title={t('Gmail usually adds this itself')} detail={t('It does within a few minutes of the mail coming. Adding it now may add it twice.')} confirm={t('Add anyway')} cancel={t('Cancel')} onConfirm={onAdd} onClose={() => setAsking(false)} />}
    </>
  )
}
