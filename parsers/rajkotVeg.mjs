import { fetchRajkotErp } from './rajkotGrain.mjs';

export async function fetchRajkotVeg(ctx) {
  return fetchRajkotErp({ ...ctx, jansiType: 2, sourceId: 'rajkotVeg' });
}
