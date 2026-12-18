import { IPageHeaderProps } from './types';

export default function PageHeader({ children, title }: IPageHeaderProps) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-extrabold text-foreground">{title}</h1>
      {children}
    </div>
  );
}
