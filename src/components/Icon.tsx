import { Baby, Banknote, Bus, Car, Coffee, CreditCard, Gift, GraduationCap, HeartPulse, Home, Landmark, MoreHorizontal, PawPrint, PiggyBank, Plane, Repeat, ShieldCheck, Shirt, ShoppingBasket, Smartphone, Sparkles, Tag, Ticket, TrendingUp, Undo2, UtensilsCrossed, Wallet, Wifi, Zap, type LucideIcon } from 'lucide-react';
const ICONS: Record<string, LucideIcon> = {
  Baby,
  Banknote,
  Bus,
  Car,
  Coffee,
  CreditCard,
  Gift,
  GraduationCap,
  HeartPulse,
  Home,
  Landmark,
  MoreHorizontal,
  PawPrint,
  PiggyBank,
  Plane,
  Repeat,
  ShieldCheck,
  Shirt,
  ShoppingBasket,
  Smartphone,
  Sparkles,
  Tag,
  Ticket,
  TrendingUp,
  Undo2,
  UtensilsCrossed,
  Wallet,
  Wifi,
  Zap
};
export function DynamicIcon({
  name,
  size = 18,
  strokeWidth = 2,
  className
}: {
  name: string;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const Component = ICONS[name] ?? Tag;
  return <Component size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />;
}