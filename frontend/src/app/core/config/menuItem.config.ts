export interface MenuItem {
  label: string;
  icon?: string;
  key?: string;
  href?: string;
  routerLink?: string;
  action?: (payload?: any) => void;
  subMenu?: MenuItem[];
  isHide?: boolean;
  expanded?: boolean;
  tooltip?: string;
}
