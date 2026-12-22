import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['@prisma/client', '@prisma/adapter-pg', 'pg', 'unpdf'],
  experimental: {
    // Pièces justificatives jusqu'à 10 Mo et CSV jusqu'à 5 Mo (+ marge pour l'encodage du formulaire).
    serverActions: { bodySizeLimit: '11mb' },
  },
};

export default nextConfig;
