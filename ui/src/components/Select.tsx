import type { ComponentProps } from 'react'
import { classes } from '../classes'

export const Select = ({ className, ...props }: ComponentProps<'select'>) => <select className={classes('select-box', className)} {...props} />
