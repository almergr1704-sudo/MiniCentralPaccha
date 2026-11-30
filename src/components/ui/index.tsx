import React from 'react';
import { cn } from '../../lib/utils';

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('glass-card overflow-hidden', className)} {...props} />;
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-6 py-4 border-b border-slate-800/80', className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn('text-base font-semibold leading-6 text-slate-100', className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-6', className)} {...props} />;
}

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'cancel' | 'ghost' | 'success';
  size?: 'sm' | 'md' | 'lg';
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', ...props }, ref) => {
    const baseStyles =
      'inline-flex items-center justify-center font-medium rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0E14] disabled:opacity-50 disabled:pointer-events-none cursor-pointer whitespace-nowrap shrink-0';
    const variants = {
      primary:
        'bg-[#3B82F6] text-white hover:bg-blue-500 border border-blue-400/20 shadow-sm',
      success:
        'bg-[#10B981] text-slate-950 font-semibold hover:bg-emerald-400 border border-emerald-400/20 shadow-sm',
      secondary:
        'bg-slate-800 text-slate-100 hover:bg-slate-700 border border-slate-700',
      outline:
        'border border-slate-700 bg-transparent text-slate-200 hover:bg-slate-800/80',
      danger:
        'bg-[#EF4444] text-white hover:bg-red-500 border border-red-400/20 shadow-sm',
      cancel:
        'bg-[#EF4444] text-white hover:bg-red-500 border border-red-400/20 shadow-sm',
      ghost:
        'bg-transparent text-slate-400 hover:bg-slate-800/70 hover:text-slate-100',
    };
    const sizes = {
      sm: 'px-3 py-1.5 text-xs',
      md: 'px-4 py-2 text-sm',
      lg: 'px-6 py-3 text-base',
    };

    return (
      <button
        ref={ref}
        className={cn(baseStyles, variants[variant], sizes[size], className)}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';

export function Badge({
  className,
  variant = 'default',
  children,
}: {
  className?: string;
  variant?: 'default' | 'success' | 'warning' | 'danger' | 'info';
  children: React.ReactNode;
}) {
  const variants = {
    default: 'bg-slate-800 text-slate-300 border border-slate-700',
    success: 'bg-[#10B981]/10 text-[#10B981] border border-[#10B981]/25',
    warning: 'bg-[#F59E0B]/10 text-[#F59E0B] border border-[#F59E0B]/25',
    danger: 'bg-[#EF4444]/10 text-[#EF4444] border border-[#EF4444]/25',
    info: 'bg-[#3B82F6]/10 text-[#3B82F6] border border-[#3B82F6]/25',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-md',
        variants[variant],
        className
      )}
    >
      {children}
    </span>
  );
}

export { Pagination } from './Pagination';
export { ImportSummaryModal } from './ImportSummaryModal';
export { ConfirmProvider, useConfirm } from './ConfirmDialog';
export { LoadingState, EmptyState, ErrorState } from './StateViews';
