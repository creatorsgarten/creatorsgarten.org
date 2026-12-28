import { useState } from 'react'

export interface CopyButtonProps {
  label: string
  getText: () => string | undefined
}

export function CopyButton(props: CopyButtonProps) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.getText() ?? '')
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <button
      type="button"
      className="rounded-md bg-[#1c1916] px-3 py-1 text-white"
      onClick={copy}
    >
      {copied ? 'Copied' : props.label}
    </button>
  )
}
