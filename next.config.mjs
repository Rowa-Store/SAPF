/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // O pdfjs (leitura da DANFE em PDF na importação de produtos) roda no
    // servidor como está no node_modules: o bundler quebra o worker dele.
    serverComponentsExternalPackages: ['pdfjs-dist'],
  },
};

export default nextConfig;
