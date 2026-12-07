import type { ComponentProps } from 'react'
import { classes } from '../classes'

export const TextBox = ({ className, ...props }: ComponentProps<'input'>) => <input className={classes('text-box', className)} {...props} />

export const TextArea = ({ className, ...props }: ComponentProps<'textarea'>) => <textarea className={classes('text-area', className)} {...props} />
