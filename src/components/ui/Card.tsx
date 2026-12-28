import type { HTMLAttributes, ReactNode } from 'react';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const PAD_CLASSES: Record<NonNullable<CardProps['padding']>, string> = {
  none: '',
  sm: 'p-3',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-6',
};

export function Card({ children, padding = 'md', className = '', ...rest }: CardProps) {
  return (
    <div
      className={`bg-white border border-[#C9D2DC] rounded-[12px] shadow-[0_1px_2px_rgba(37,45,56,0.06)] ${PAD_CLASSES[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
