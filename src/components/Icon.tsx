import {
  Bike, Bus, Car, Train, Fuel, Utensils, Coffee, Pizza, Sandwich, Smartphone, Wifi, Zap, ShoppingBag, Shirt, GraduationCap,
  BookOpen, Briefcase, Repeat, Film, Gamepad2, Music, Receipt, HeartPulse, Dumbbell, Circle, Wallet, PiggyBank, Laptop, Camera,
  Plane, Shield, House, Gift, CreditCard, Landmark, Star, Folder, Target, Sparkles, Baby, PawPrint, Scissors, type LucideIcon,
} from 'lucide-react';

export const ICONS: Record<string, LucideIcon> = {
  bike: Bike, bus: Bus, car: Car, train: Train, fuel: Fuel, utensils: Utensils, coffee: Coffee, pizza: Pizza,
  sandwich: Sandwich, phone: Smartphone, wifi: Wifi, zap: Zap, bag: ShoppingBag, shirt: Shirt, school: GraduationCap,
  book: BookOpen, briefcase: Briefcase, repeat: Repeat, film: Film, game: Gamepad2, music: Music, receipt: Receipt,
  heart: HeartPulse, gym: Dumbbell, circle: Circle, wallet: Wallet, piggy: PiggyBank, laptop: Laptop, camera: Camera,
  plane: Plane, shield: Shield, home: House, gift: Gift, card: CreditCard, bank: Landmark, star: Star, folder: Folder,
  target: Target, sparkles: Sparkles, baby: Baby, pet: PawPrint, scissors: Scissors,
};

export function Icon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  const C = ICONS[name] ?? Circle;
  return <C size={size} strokeWidth={1.8} className={className} aria-hidden />;
}

export function IconBadge({ icon, color, size = 32 }: { icon: string; color: string; size?: number }) {
  return (
    <span className="ico-badge" style={{ width: size, height: size, background: `color-mix(in srgb, ${color} 16%, transparent)`, color }}>
      <Icon name={icon} size={Math.round(size * 0.5)} />
    </span>
  );
}

export function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <span className="brand-mark" style={{ width: size, height: size }} aria-hidden>
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24"><line x1="15" y1="4" x2="9" y2="20" stroke="var(--accent)" strokeWidth="3.2" strokeLinecap="round" /></svg>
    </span>
  );
}

/** The Bor/d wordmark: bold, with the "/d" in the accent colour. */
export function Wordmark({ short }: { short?: boolean }) {
  return (
    <span className="wordmark" aria-label="Bor/d">
      {short ? <><span className="accent">/</span></> : <>Bor<span className="accent">/d</span></>}
    </span>
  );
}
