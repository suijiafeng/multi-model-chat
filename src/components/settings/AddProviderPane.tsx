import { ChevronRight } from 'lucide-react';
import { VENDOR_PRESETS, type VendorPreset } from '../../constants/providerPresets';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';

export interface AddProviderPaneProps {
  showDemoHint: boolean;
  onAddVendor: (vendor: VendorPreset) => void;
  onAddCustom: () => void;
}

const AddProviderPane = ({ showDemoHint, onAddVendor, onAddCustom }: AddProviderPaneProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();
  const helpTextCls = `text-xs leading-relaxed ${classes.mutedText}`;

  return (
    <div>
      {showDemoHint && <p className={`mb-3 ${helpTextCls}`}>{t('demoHint')}</p>}
      <div className="grid grid-cols-2 gap-x-3 sm:gap-x-5">
        {VENDOR_PRESETS.map((vendor) => (
          <button
            key={vendor.id}
            type="button"
            onClick={() => onAddVendor(vendor)}
            className={`flex min-h-11 sm:min-h-12 items-center justify-between gap-1 border-b px-1 sm:px-2 text-left text-sm ${classes.hairline} ${classes.buttonHover} ${classes.focusRing}`}
          >
            {vendor.name}
            <ChevronRight
              aria-hidden="true"
              size={15}
              strokeWidth={1.6}
              className={`shrink-0 ${classes.tertiaryText}`}
            />
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={onAddCustom}
        className={`mt-2 flex min-h-11 w-full items-center justify-between rounded-lg px-1 sm:px-2 text-sm ${classes.buttonHover} ${classes.focusRing}`}
      >
        {t('set.customProviderDefaultName')}
        <ChevronRight
          aria-hidden="true"
          size={15}
          strokeWidth={1.6}
          className={classes.tertiaryText}
        />
      </button>
    </div>
  );
};

export default AddProviderPane;
