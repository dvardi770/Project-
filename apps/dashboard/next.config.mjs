/** @type {import('next').NextConfig} */
const nextConfig = {
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@jewelry/db', '@jewelry/platforms', '@jewelry/shared'],
  // Prisma loads a native query engine and rhino3dm (the CAD reader) a WebAssembly file; leave both
  // to Node's own resolution.
  serverExternalPackages: ['@prisma/client', 'rhino3dm'],
  poweredByHeader: false,
  // The build checks the app's own code; its tests (which use the ring lab's test files, not in the
  // Docker image) are checked by `pnpm typecheck`.
  typescript: { tsconfigPath: 'tsconfig.build.json' },
};

export default nextConfig;
