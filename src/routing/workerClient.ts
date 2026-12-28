import type { BuildingDataset } from '../types/buildings';
import type { RoutingGraph } from '../types/graph';
import type { TileManifest } from '../types/tiles';
import type {
  DepartureForecastSlot,
  DualRouteResponse,
  RouteQuery,
} from './types';
import type {
  ForecastSlotInput,
  TiledRouteMeta,
  WorkerRequest,
  WorkerResponse,
} from '../workers/routing.worker';

type WorkerRequestPayload =
  | { type: 'INIT'; graph: RoutingGraph; buildings?: BuildingDataset | null }
  | { type: 'INIT_TILES'; manifest: TileManifest }
  | { type: 'ROUTE'; query: RouteQuery }
  | { type: 'ROUTE_TILED'; query: RouteQuery }
  | { type: 'FORECAST'; query: RouteQuery; slots: ForecastSlotInput[] };

type PendingResolver = {
  resolve: (value: WorkerResponse) => void;
  reject: (reason: Error) => void;
};

export class RoutingWorkerClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<number, PendingResolver>();

  constructor() {
    this.worker = new Worker(
      new URL('../workers/routing.worker.ts', import.meta.url),
      { type: 'module' },
    );

    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);

      if (msg.type === 'ERROR') {
        entry.reject(new Error(msg.error));
      } else {
        entry.resolve(msg);
      }
    };

    this.worker.onerror = (err) => {
      for (const entry of this.pending.values()) {
        entry.reject(new Error(err.message || 'Routing worker crashed'));
      }
      this.pending.clear();
    };
  }

  private send(payload: WorkerRequestPayload): Promise<WorkerResponse> {
    const id = this.nextId++;
    return new Promise<WorkerResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const msg: WorkerRequest = { ...payload, id };
      this.worker.postMessage(msg);
    });
  }

  async init(
    graph: RoutingGraph,
    buildings?: BuildingDataset | null,
  ): Promise<{ nodeCount: number; edgeCount: number }> {
    const res = await this.send({ type: 'INIT', graph, buildings });
    if (res.type !== 'INIT_OK') {
      throw new Error('Unexpected worker response for INIT');
    }
    return { nodeCount: res.nodeCount, edgeCount: res.edgeCount };
  }

  async initTiles(
    manifest: TileManifest,
  ): Promise<{ nodeCount: number; edgeCount: number }> {
    const res = await this.send({ type: 'INIT_TILES', manifest });
    if (res.type !== 'INIT_OK') {
      throw new Error('Unexpected worker response for INIT_TILES');
    }
    return { nodeCount: res.nodeCount, edgeCount: res.edgeCount };
  }

  async computeDualRoutes(query: RouteQuery): Promise<DualRouteResponse> {
    const res = await this.send({ type: 'ROUTE', query });
    if (res.type !== 'ROUTE_OK') {
      throw new Error('Unexpected worker response for ROUTE');
    }
    return res.result;
  }

  async computeTiledDualRoutes(
    query: RouteQuery,
  ): Promise<{ result: DualRouteResponse; meta: TiledRouteMeta }> {
    const res = await this.send({ type: 'ROUTE_TILED', query });
    if (res.type !== 'ROUTE_TILED_OK') {
      throw new Error('Unexpected worker response for ROUTE_TILED');
    }
    return { result: res.result, meta: res.meta };
  }

  async computeDepartureForecast(
    query: RouteQuery,
    slots: ForecastSlotInput[],
  ): Promise<DepartureForecastSlot[]> {
    const res = await this.send({ type: 'FORECAST', query, slots });
    if (res.type !== 'FORECAST_OK') {
      throw new Error('Unexpected worker response for FORECAST');
    }
    return res.slots;
  }

  dispose(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
