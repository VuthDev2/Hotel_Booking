export type RomdoulRoomUnit = {
  number: string
  province: string
  roomTypeId: string
  roomTypeName: string
  bed: '1 Single bed' | '1 Double bed' | '2 Double beds'
  maxGuests: number
  floor: 1 | 2 | 3
}

/**
 * Romdoul Hotel (Siem Reap, Cambodia) — 25 individual rooms,
 * each uniquely named after one of Cambodia's 25 provinces / capital city.
 */
export const ROMDOUL_25_ROOMS: RomdoulRoomUnit[] = [
  // Siem Reap Pool Villa (2 rooms · 1 Double bed)
  { number: '101', province: 'Siem Reap', roomTypeId: 'rm_angkor_pool_villa', roomTypeName: 'Siem Reap Pool Villa', bed: '1 Double bed', maxGuests: 2, floor: 1 },
  { number: '102', province: 'Preah Vihear', roomTypeId: 'rm_angkor_pool_villa', roomTypeName: 'Siem Reap Pool Villa', bed: '1 Double bed', maxGuests: 2, floor: 1 },

  // Kampot Riverside Bungalow (4 rooms · 1 Double bed)
  { number: '103', province: 'Kampot', roomTypeId: 'rm_angkor_lotus_bungalow', roomTypeName: 'Kampot Riverside Bungalow', bed: '1 Double bed', maxGuests: 2, floor: 1 },
  { number: '104', province: 'Preah Sihanouk', roomTypeId: 'rm_angkor_lotus_bungalow', roomTypeName: 'Kampot Riverside Bungalow', bed: '1 Double bed', maxGuests: 2, floor: 1 },
  { number: '105', province: 'Koh Kong', roomTypeId: 'rm_angkor_lotus_bungalow', roomTypeName: 'Kampot Riverside Bungalow', bed: '1 Double bed', maxGuests: 2, floor: 1 },
  { number: '106', province: 'Takeo', roomTypeId: 'rm_angkor_lotus_bungalow', roomTypeName: 'Kampot Riverside Bungalow', bed: '1 Double bed', maxGuests: 2, floor: 1 },

  // Battambang Heritage Suite (4 rooms · 2 Double beds)
  { number: '201', province: 'Battambang', roomTypeId: 'rm_angkor_villa', roomTypeName: 'Battambang Heritage Suite', bed: '2 Double beds', maxGuests: 4, floor: 2 },
  { number: '202', province: 'Banteay Meanchey', roomTypeId: 'rm_angkor_villa', roomTypeName: 'Battambang Heritage Suite', bed: '2 Double beds', maxGuests: 4, floor: 2 },
  { number: '203', province: 'Pursat', roomTypeId: 'rm_angkor_villa', roomTypeName: 'Battambang Heritage Suite', bed: '2 Double beds', maxGuests: 4, floor: 2 },
  { number: '204', province: 'Pailin', roomTypeId: 'rm_angkor_villa', roomTypeName: 'Battambang Heritage Suite', bed: '2 Double beds', maxGuests: 4, floor: 2 },

  // Mondulkiri Garden Suite (6 rooms · 1 Double bed)
  { number: '205', province: 'Mondulkiri', roomTypeId: 'rm_angkor_courtyard', roomTypeName: 'Mondulkiri Garden Suite', bed: '1 Double bed', maxGuests: 2, floor: 2 },
  { number: '206', province: 'Ratanakiri', roomTypeId: 'rm_angkor_courtyard', roomTypeName: 'Mondulkiri Garden Suite', bed: '1 Double bed', maxGuests: 2, floor: 2 },
  { number: '207', province: 'Kratie', roomTypeId: 'rm_angkor_courtyard', roomTypeName: 'Mondulkiri Garden Suite', bed: '1 Double bed', maxGuests: 2, floor: 2 },
  { number: '208', province: 'Stung Treng', roomTypeId: 'rm_angkor_courtyard', roomTypeName: 'Mondulkiri Garden Suite', bed: '1 Double bed', maxGuests: 2, floor: 2 },
  { number: '209', province: 'Kampong Thom', roomTypeId: 'rm_angkor_courtyard', roomTypeName: 'Mondulkiri Garden Suite', bed: '1 Double bed', maxGuests: 2, floor: 2 },
  { number: '210', province: 'Oddar Meanchey', roomTypeId: 'rm_angkor_courtyard', roomTypeName: 'Mondulkiri Garden Suite', bed: '1 Double bed', maxGuests: 2, floor: 2 },

  // Phnom Penh Horizon Suite (4 rooms · 2 Double beds)
  { number: '301', province: 'Phnom Penh', roomTypeId: 'rm_angkor_horizon_suite', roomTypeName: 'Phnom Penh Horizon Suite', bed: '2 Double beds', maxGuests: 4, floor: 3 },
  { number: '302', province: 'Kandal', roomTypeId: 'rm_angkor_horizon_suite', roomTypeName: 'Phnom Penh Horizon Suite', bed: '2 Double beds', maxGuests: 4, floor: 3 },
  { number: '303', province: 'Kampong Cham', roomTypeId: 'rm_angkor_horizon_suite', roomTypeName: 'Phnom Penh Horizon Suite', bed: '2 Double beds', maxGuests: 4, floor: 3 },
  { number: '304', province: 'Tbong Khmum', roomTypeId: 'rm_angkor_horizon_suite', roomTypeName: 'Phnom Penh Horizon Suite', bed: '2 Double beds', maxGuests: 4, floor: 3 },

  // Kep Courtyard Deluxe (5 rooms · 1 Single bed)
  { number: '305', province: 'Kep', roomTypeId: 'rm_angkor_garden_twin', roomTypeName: 'Kep Courtyard Deluxe', bed: '1 Single bed', maxGuests: 1, floor: 3 },
  { number: '306', province: 'Kampong Chhnang', roomTypeId: 'rm_angkor_garden_twin', roomTypeName: 'Kep Courtyard Deluxe', bed: '1 Single bed', maxGuests: 1, floor: 3 },
  { number: '307', province: 'Kampong Speu', roomTypeId: 'rm_angkor_garden_twin', roomTypeName: 'Kep Courtyard Deluxe', bed: '1 Single bed', maxGuests: 1, floor: 3 },
  { number: '308', province: 'Prey Veng', roomTypeId: 'rm_angkor_garden_twin', roomTypeName: 'Kep Courtyard Deluxe', bed: '1 Single bed', maxGuests: 1, floor: 3 },
  { number: '309', province: 'Svay Rieng', roomTypeId: 'rm_angkor_garden_twin', roomTypeName: 'Kep Courtyard Deluxe', bed: '1 Single bed', maxGuests: 1, floor: 3 },
]

export function getProvinceByRoomNumber(roomNumber: string | null | undefined): string | null {
  if (!roomNumber) return null
  const found = ROMDOUL_25_ROOMS.find((r) => r.number === roomNumber)
  return found ? found.province : null
}
