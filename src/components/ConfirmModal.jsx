import { Modal } from './Modal'
import { IconAlert } from './Icons'

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  danger = true,
  onConfirm,
  onClose,
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      maxWidth={420}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={danger ? 'danger' : 'primary'}
            onClick={() => {
              onConfirm()
              onClose()
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="confirm-content">
        <div className={`confirm-icon ${danger ? 'danger' : ''}`}>
          <IconAlert size={20} />
        </div>
        <p className="confirm-text">{message}</p>
      </div>
    </Modal>
  )
}
