import * as Sentry from '@sentry/astro'

Sentry.init({
  dsn: 'https://df2948d525ea90ca0a620e1b6d6c083e@o4506355720323072.ingest.sentry.io/4506355722354688',
  enabled: import.meta.env.PROD,
  tracesSampleRate: 1.0,
})
