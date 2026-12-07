import type { ComponentProps } from 'react'

export const Select = (props: ComponentProps<'select'>) => (
  <div className="select-box">
    <select {...props} />
  </div>
)
