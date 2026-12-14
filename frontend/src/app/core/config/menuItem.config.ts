import { FeatureKey } from '../services/feature-flags.service';

export interface MenuItem {
  label: string;
  icon?: string;
  key?: string;
  featureKey?: FeatureKey;
  href?: string;
  routerLink?: string;
  action?: (payload?: any) => void;
  subMenu?: MenuItem[];
  isHide?: boolean;
  expanded?: boolean;
  tooltip?: string;
}
