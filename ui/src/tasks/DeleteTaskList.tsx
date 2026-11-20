import { Confirm } from '../components/Confirm'
import { t, tn } from '../i18n'

/** Confirmation before deleting a list kept on this Mac, saying how many tasks go with it. */
export function DeleteTaskList({ name, tasks, onConfirm, onClose }: { name: string; tasks: number; onConfirm: () => void; onClose: () => void }) {
  return (
    <Confirm
      title={t('Delete {list}?', { list: name })}
      detail={tasks ? tn(tasks, 'Its {n} task goes too. This can’t be undone.', 'Its {n} tasks go too. This can’t be undone.') : t('It holds no tasks.')}
      confirm={t('Delete {list}', { list: name })}
      cancel={t('Keep')}
      danger
      onConfirm={onConfirm}
      onClose={onClose}
    />
  )
}
