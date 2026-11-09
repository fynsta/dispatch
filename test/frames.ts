/** The page a mail's frame shows, as HTML; '' when there is no frame. */
export const framed = (frame: Element | null | undefined) => (frame as HTMLIFrameElement | null | undefined)?.contentDocument?.documentElement.outerHTML ?? ''
