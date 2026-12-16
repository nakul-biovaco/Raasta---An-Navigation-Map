export type VehicleCategory =
  | 'car'
  | 'motorcycle'
  | 'truck'
  | 'bus'
  | 'van'
  | 'bicycle'

export type VehicleAccessProfile =
  | 'standard_passenger'
  | 'two_wheeler'
  | 'light_commercial'
  | 'heavy_commercial'
  | 'public_transit'
  | 'non_motorized'

export type HazmatClass =
  | 'none'
  | 'explosive'
  | 'flammable'
  | 'toxic'
  | 'corrosive'
  | 'other_regulated'

export interface VehicleRestrictions {
  heightMeters?: number
  widthMeters?: number
  lengthMeters?: number
  grossWeightKg?: number
  axleWeightKg?: number
  hasTrailer?: boolean
  trailerCount?: number
  hazmatRestrictions: HazmatClass[]
  accessProfile: VehicleAccessProfile
  /** Explicitly indicates whether real-world road clearance checks ran (false in Step 06). */
  restrictionsEvaluated: boolean
}

export interface VehicleProfile {
  id: string
  category: VehicleCategory
  label: string
  description: string
  restrictions: VehicleRestrictions
}
