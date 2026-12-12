/**
 * Compact building tuple: [heightMeters, outerRingCoords]
 */
export type BuildingTuple = [heightM: number, ring: [number, number][]];

export interface BuildingDataset {
  meta: {
    region: string;
    count: number;
  };
  buildings: BuildingTuple[];
}
