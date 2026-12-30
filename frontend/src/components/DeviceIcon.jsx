import {
  Globe,
  HardDrive,
  Network,
  Radio,
  Router,
  Server,
  Shield,
} from 'lucide-react'

export function DeviceIcon({ type, className = 'w-4 h-4' }) {
  switch (type) {
    case 'router':
      return <Router className={className} />
    case 'switch':
      return <Network className={className} />
    case 'firewall':
      return <Shield className={className} />
    case 'dns':
      return <Globe className={className} />
    case 'web':
      return <Globe className={className} />
    case 'ap':
      return <Radio className={className} />
    case 'storage':
      return <HardDrive className={className} />
    default:
      return <Server className={className} />
  }
}
