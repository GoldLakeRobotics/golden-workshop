import { APP_NAME, ORGANISATION } from '../app/config'

/** Provisional mark (hex nut over water) until Gold Lake Robotics artwork is supplied. */
export function Logo() {
  return (
    <span className="flex items-center gap-2">
      <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={28} height={28} />
      <span className="leading-tight">
        <span className="block text-sm font-semibold">{APP_NAME}</span>
        <span className="block text-xs text-gold-text">{ORGANISATION}</span>
      </span>
    </span>
  )
}
