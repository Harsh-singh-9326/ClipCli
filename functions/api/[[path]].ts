import { proxyToOrigin, type PagesProxyEnv } from '../_proxy';

export const onRequest: PagesFunction<PagesProxyEnv> = async (context) => {
  return proxyToOrigin(context.request, context.env);
};
