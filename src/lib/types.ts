export type Ride = {
    id: number;
    name: string;
    is_open: boolean;
    wait_time: number;
    last_updated: string; // ISO String
}

export type QueueTimeData = {
    lands: {
        id: number;
        name: string;
        rides: Ride[]
    }[]
}

export type RideWaitTimeEntry = {
    rideId: number;
    rideName: string;
    waitTime: number;
    snapshotTime: Date;
};

export type RideWaitTimeHistory = RideWaitTimeEntry[];

export type RideWaitTimeTrend = {
    trend: number;
    startTime: Date;
    endTime: Date;
}

export type RideWaitTimeTrends = RideWaitTimeTrend[];

export type RideWaitTimeTrendMap = {
    [rideId: number]: RideWaitTimeTrends;
}

export type RideType = 'ATTRACTION' | 'SHOW' | 'RESTAURANT';
export type RideStatus = 'OPERATING' | 'CLOSED';

export type LiveRideDataEntry = {
    id: string;
    parkId: string;
    externalId: string;
    entityType: RideType;
    name: string;
    status: RideStatus;
    lastUpdated: string; // ISO date string
    operatingHours?: {
        startTime: string; // ISO date string
        endTime: string; // ISO date string
    }[];
    queue?: {
        STANDBY: {
            waitTime: number;
        },
        RETURN_TIME?: {
            state: string
            returnStart: string
            returnEnd: string | null
        }
    };
    forecast?: {
        percentage: number;
        waitTime: number;
        time: string; // ISO date string
    }[];
}

export type LiveRideData = LiveRideDataEntry[];

export type ParkData = {
    id: string;
    entityType: string;
    name: string;
    timezone: string;
    liveData: LiveRideData;
}

// API response types for external services
export interface AttractionDataEntry {
    id: number;
    rideId: string;
    externalId: string;
    parkId: string;
    entityType: string;
    name: string;
    status: string;
    lastUpdated: string; // ISO date string
    createdAt: string; // ISO date string
    operatingHours: string;
    standbyWaitTime: number;
    returnTimeState: string;
    returnStart: string;
    returnEnd: string | null;
    forecast: string; // Array of JSON objects stringified
}

// New API response types for the updated wait-times API
export interface LiveWaitTimeEntry {
    rideId: string;
    rideName: string;
    waitTime: number | null;
    // Latest crowdsourced measured wait (rollup P50, minutes) — the "actual"
    // counterpart to the posted waitTime. null/absent when there is no crowd
    // data for the ride yet (or the API predates the rollup join).
    measuredWait?: number | null;
    status: string;
    lastUpdated: string; // ISO date string
    forecast?: {
        percentage: number;
        waitTime: number;
        time: string; // ISO date string
    }[];
}

// One crowdsourced measured-wait bucket — the "actual" time series that
// parallels RideHistoryEntry. Waits are in minutes.
export interface MeasuredWaitEntry {
    bucketStart: string; // ISO date string (UTC bucket start)
    waitP50: number;
    waitP25: number;
    waitP75: number;
    sampleCount: number;
    meanConfidence: number; // 0..1
}

export interface RideHistoryEntry {
    // null = closed / no standby reported at this snapshot (distinct from a 0-min walk-on)
    waitTime: number | null;
    status?: string;
    snapshotTime: string; // ISO date string
}

// New attraction atlas types
export interface AttractionAtlasEntry {
    rideId: string;
    rideName: string;
}

export interface ParkAtlasEntry {
    parkId: string;
    parkName: string;
    rides: AttractionAtlasEntry[];
}

// One forward model-forecast point for a ride (from ride_prediction): the
// predicted posted wait at a future target time, with a P25/P75 band. Minutes.
export interface PredictionEntry {
    targetTime: string; // ISO date string (UTC)
    horizonMin: number;
    predictedWait: number;
    lowerWait: number;
    upperWait: number;
    modelVersion: string;
}

export type GroupedRidesHistory = Record<string, RideHistoryEntry[]>;

// Crowdsourced measured-wait series, keyed by rideId (parallel to
// GroupedRidesHistory). Empty/absent until rollups exist for a ride.
export type GroupedMeasuredWaits = Record<string, MeasuredWaitEntry[]>;

// Forward model forecast per ride (from ride_prediction), keyed by rideId and
// ordered by targetTime. Absent until the batch predict job has run for a ride.
export type GroupedPredictions = Record<string, PredictionEntry[]>;

export interface WaitTimesResponse {
    liveWaitTime: LiveWaitTimeEntry[];
    attractionAtlas: ParkAtlasEntry[];
    groupedRidesHistory: GroupedRidesHistory;
    // Present once the API is deployed with the rollup join; optional so the
    // client stays compatible with an older API that omits it.
    groupedMeasuredWaits?: GroupedMeasuredWaits;
    // Present once the API is deployed with the prediction join; optional for
    // the same backward-compatibility reason.
    groupedPredictions?: GroupedPredictions;
}
