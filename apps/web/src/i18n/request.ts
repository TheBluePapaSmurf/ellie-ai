import { getRequestConfig } from 'next-intl/server';
import { authMessages } from '@ellie/mod-auth/ui';
import { avatarsMessages } from '@ellie/mod-avatars/ui';
import { billingMessages } from '@ellie/mod-billing/ui';
import { dashboardMessages } from '@ellie/mod-dashboard/ui';
import { creditsMessages } from '@ellie/mod-credits/ui';
import { customPlanMessages } from '@ellie/mod-custom-plans/ui';
import { dailyMessages } from '@ellie/mod-daily/ui';
import { editorMessages } from '@ellie/mod-editor/ui';
import { generationMessages } from '@ellie/mod-generation/ui';
import { mediaMessages } from '@ellie/mod-media/ui';
import { postSchedulerMessages } from '@ellie/mod-post-scheduler/ui';
import { productsMessages } from '@ellie/mod-products/ui';
import { templatesMessages } from '@ellie/mod-templates/ui';
import { adminMessages } from '@ellie/mod-admin/ui';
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
  ...templatesMessages,
  ...creditsMessages,
  ...generationMessages,
  ...mediaMessages,
  ...editorMessages,
  ...avatarsMessages,
  ...dailyMessages,
  ...postSchedulerMessages,
  ...billingMessages,
  ...customPlanMessages,
  ...adminMessages,
};

export default getRequestConfig(async () => ({ locale: 'en', messages }));
