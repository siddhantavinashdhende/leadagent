import type { StepInput } from './types';

export const DEFAULT_STEPS: StepInput[] = [
  {
    delay_days: 0,
    subject: 'Quick idea for {{company}}',
    body: `Hi {{first_name|there}},

{{personalized_opener}}

I'm {{sender_name}} from {{sender_company}}. We help businesses like {{company}} [describe the outcome you deliver], for example [one concrete result for a similar client].

Here is a two-minute overview of how it works: {{deck_link}}

If it's worth a 15-minute call, pick any time that suits you: {{calendar_link}}

Best,
{{sender_name}}
{{sender_title}}, {{sender_company}}`,
  },
  {
    delay_days: 3,
    subject: '',
    body: `Hi {{first_name|there}},

Bringing this back to the top of your inbox in case it got buried. I'm happy to share a couple of examples relevant to {{company}}.

If it helps, you can grab a slot here: {{calendar_link}}

{{sender_name}}`,
  },
  {
    delay_days: 5,
    subject: '',
    body: `Hi {{first_name|there}},

I won't keep following up. If [the outcome you deliver] becomes a priority for {{company}}, my calendar is open: {{calendar_link}}

All the best,
{{sender_name}}`,
  },
];

/** Placeholder text from the starter template that must be replaced before saving. */
export const STARTER_PLACEHOLDERS = /\[(describe the outcome you deliver|one concrete result for a similar client|the outcome you deliver)\]/i;
