// The host's client and the app's root element, for a part that is not a route.
import { getRouteApi } from '@tanstack/react-router';

const root = getRouteApi('__root__');

export const useReviewContext = () => root.useRouteContext();
