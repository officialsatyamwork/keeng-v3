import heroImg from '../assets/catalogue/hero.jpg'
import haircutImg from '../assets/catalogue/haircut-2.jpg'
import floorImg from '../assets/catalogue/spa.jpg'
import colourImg from '../assets/catalogue/color.jpg'
import makeupImg from '../assets/catalogue/makeup.jpg'

export const CATALOGUE_BACKGROUNDS = [
  { id: 'classic', name: 'Classic', image: heroImg },
  { id: 'haircut', name: 'Haircut', image: haircutImg },
  { id: 'floor', name: 'Salon floor', image: floorImg },
  { id: 'colour', name: 'Colour', image: colourImg },
  { id: 'makeup', name: 'Makeup', image: makeupImg },
]

export function catalogueBackground(id) {
  return CATALOGUE_BACKGROUNDS.find(row => row.id === id) || CATALOGUE_BACKGROUNDS[0]
}
