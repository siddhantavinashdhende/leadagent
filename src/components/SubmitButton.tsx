'use client';

import type { ComponentProps } from 'react';
import { useFormStatus } from 'react-dom';
import { buttonClass, cx } from './ui';

export function SubmitButton({
  children,
  pendingText,
  variant = 'primary',
  size = 'md',
  confirm,
  className,
  ...props
}: ComponentProps<'button'> & {
  pendingText?: string;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  confirm?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      {...props}
      disabled={pending || props.disabled}
      aria-busy={pending}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
        props.onClick?.(e);
      }}
      className={cx(buttonClass(variant, size), className)}
    >
      {pending ? (pendingText ?? 'Working…') : children}
    </button>
  );
}
