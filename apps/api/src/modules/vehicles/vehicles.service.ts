import { Injectable } from '@nestjs/common'
import type { VehicleCategory, VehicleProfile } from '@raasta/shared-types'

const INDIA_VEHICLE_PROFILES: readonly VehicleProfile[] = [
  {
    id: 'india-car-standard',
    category: 'car',
    label: 'Passenger Car / SUV',
    description:
      'Standard 4-wheeler personal vehicle; restrictions not yet evaluated.',
    restrictions: {
      hazmatRestrictions: ['none'],
      accessProfile: 'standard_passenger',
      restrictionsEvaluated: false,
    },
  },
  {
    id: 'india-motorcycle-standard',
    category: 'motorcycle',
    label: 'Motorcycle / Scooter',
    description:
      'Two-wheeler profile requiring expressway two-wheeler prohibition checks in future steps.',
    restrictions: {
      hazmatRestrictions: ['none'],
      accessProfile: 'two_wheeler',
      restrictionsEvaluated: false,
    },
  },
  {
    id: 'india-truck-heavy',
    category: 'truck',
    label: 'Commercial Truck',
    description:
      'Heavy goods carrier schema prepared for height, width, axle weight, no-entry window, and hazmat checks.',
    restrictions: {
      hasTrailer: false,
      trailerCount: 0,
      hazmatRestrictions: ['none'],
      accessProfile: 'heavy_commercial',
      restrictionsEvaluated: false,
    },
  },
  {
    id: 'india-bus-transit',
    category: 'bus',
    label: 'Bus / Coach',
    description:
      'Passenger coach schema prepared for bridge weight and height clearances.',
    restrictions: {
      hazmatRestrictions: ['none'],
      accessProfile: 'public_transit',
      restrictionsEvaluated: false,
    },
  },
  {
    id: 'india-van-lcv',
    category: 'van',
    label: 'Light Commercial Van',
    description:
      'Urban delivery commercial van schema prepared for city restriction evaluation.',
    restrictions: {
      hazmatRestrictions: ['none'],
      accessProfile: 'light_commercial',
      restrictionsEvaluated: false,
    },
  },
  {
    id: 'india-bicycle-standard',
    category: 'bicycle',
    label: 'Bicycle',
    description:
      'Non-motorized two-wheeler profile for local corridors.',
    restrictions: {
      hazmatRestrictions: ['none'],
      accessProfile: 'non_motorized',
      restrictionsEvaluated: false,
    },
  },
] as const

@Injectable()
export class VehiclesService {
  listProfiles(): readonly VehicleProfile[] {
    return INDIA_VEHICLE_PROFILES
  }

  getProfileByCategory(
    category: VehicleCategory,
  ): VehicleProfile | undefined {
    return INDIA_VEHICLE_PROFILES.find((p) => p.category === category)
  }
}
