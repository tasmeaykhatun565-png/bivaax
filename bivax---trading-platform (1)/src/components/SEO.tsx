import React from 'react';
import { Helmet } from 'react-helmet-async';

interface SEOProps {
  title?: string;
  description?: string;
  keywords?: string;
  canonical?: string;
}

const SEO: React.FC<SEOProps> = ({ 
  title, 
  description, 
  keywords, 
  canonical 
}) => {
  const siteTitle = "Bivaax Trading | Premium Binary Options Trading Platform";
  const fullTitle = title ? `${title} | Bivaax Trading` : siteTitle;
  const defaultDesc = "Bivaax Trade is a leading binary options trading platform. Trade global markets, indices, and currencies with Bivaax.";
  const defaultKeywords = "Bivaax trade, Bivaax, Bivaax trading, binary trade, Bivaax binary trade, binary options";

  return (
    <Helmet>
      <title>{fullTitle}</title>
      <meta name="description" content={description || defaultDesc} />
      <meta name="keywords" content={keywords || defaultKeywords} />
      {canonical && <link rel="canonical" href={canonical} />}
      
      {/* Open Graph */}
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={description || defaultDesc} />
      
      {/* Twitter */}
      <meta property="twitter:title" content={fullTitle} />
      <meta property="twitter:description" content={description || defaultDesc} />
    </Helmet>
  );
};

export default SEO;
