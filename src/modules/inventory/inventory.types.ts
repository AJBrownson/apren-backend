export interface ReserveStayInput {
  readonly roomTypeId: string;
  readonly checkIn: string;
  readonly checkOut: string;
  readonly rooms: number;
}

export interface ReservedStayNight {
  readonly roomInventoryId: string;
  readonly date: string;
  readonly priceKobo: bigint;
}

export interface ReleaseStayByRangeInput {
  readonly roomTypeId: string;
  readonly checkIn: string;
  readonly checkOut: string;
  readonly rooms: number;
}

export interface ReleaseStayByNightsInput {
  readonly nights: ReadonlyArray<{
    readonly roomInventoryId: string;
    readonly quantity: number;
  }>;
}

export type ReleaseStayInput = ReleaseStayByRangeInput | ReleaseStayByNightsInput;

export interface ReserveDiningInput {
  readonly slotId: string;
  readonly partySize: number;
}

export interface ReservedDiningSlot {
  readonly slotId: string;
  readonly listingId: string;
  readonly startsAt: Date;
  readonly durationMins: number;
  readonly capacity: number;
  readonly bookedCovers: number;
}

export interface ReleaseDiningInput {
  readonly slotId: string;
  readonly partySize: number;
}

export interface ReserveExperienceInput {
  readonly sessionId: string;
  readonly guests: number;
}

export interface ReservedExperienceSession {
  readonly sessionId: string;
  readonly listingId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly capacity: number;
  readonly bookedSeats: number;
  readonly priceKobo: bigint;
}

export interface ReleaseExperienceInput {
  readonly sessionId: string;
  readonly guests: number;
}
