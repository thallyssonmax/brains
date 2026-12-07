import type { ComponentPropsWithRef } from 'react';
import { LoaderCircle } from 'lucide-react';

type ButtonProps = ComponentPropsWithRef<'button'> & { loading?: boolean; loadingLabel?: string };

export function Button({ type, children, loading, loadingLabel, disabled, ...props }: ButtonProps) {
  return <button {...props} type={type} data-slot="button" data-loading={loading || undefined}
    disabled={disabled || loading} aria-busy={loading || props['aria-busy']}
    aria-label={loading && loadingLabel ? loadingLabel : props['aria-label']}>
    {loading ? <><span className="button-loading-content">{children}</span><LoaderCircle className="button-loading-spinner" size={20} aria-hidden="true" /></> : children}
  </button>;
}
