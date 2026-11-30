import { getRequestConfig } from 'next-intl/server';
import { authMessages } from '@ellie/mod-auth/ui';
import { dashboardMessages } from '@ellie/mod-dashboard/ui';
import { creditsMessages } from '@ellie/mod-credits/ui';
import { generationMessages } from '@ellie/mod-generation/ui';
import { productsMessages } from '@ellie/mod-products/ui';
import { shellMessages } from './shell-messages';

/**
 * i18n composition: each module owns its own namespace of messages; the shell merges them.
 * Single locale for the alpha; adding Dutch = a sibling message object per module + locale detection.
 */
const messages = {
  ...shellMessages,
  ...authMessages,
  ...dashboardMessages,
  ...productsMessages,
  ...creditsMessages,
  ...generationMessages,
};

export default getRequestConfig(async () => ({ locale: 'en', messages }));
