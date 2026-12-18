export interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    value: number;
    dataKey: 'total' | 'known' | 'learning';
    color: string;
  }>;
  label?: string;
}
