import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion } from 'motion/react';
import { 
  Award, 
  ArrowRight, 
  Users, 
  DollarSign, 
  TrendingUp, 
  Percent, 
  Zap, 
  ChevronDown, 
  ShieldCheck, 
  MessageSquare,
  Globe,
  PieChart,
  Bot,
  Laptop
} from 'lucide-react';
import { Logo } from '../components/Logo';
import SEO from '../components/SEO';

export default function AffiliateLandingPage() {
  const navigate = useNavigate();
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  // Interactive Calculator State
  const [tradersCount, setTradersCount] = useState(50);
  const [avgTradeVolume, setAvgTradeVolume] = useState(5000);

  // Dynamic RevShare Rate based on referrals count
  const getRevShareRate = (count: number) => {
    if (count <= 10) return 50;
    if (count <= 50) return 60;
    if (count <= 100) return 70;
    return 80;
  };

  const revShareRate = getRevShareRate(tradersCount);
  // Estimate platform fee/revenue rate as 2.5% of total traded volume
  const estimatedPlatformRevenue = tradersCount * avgTradeVolume * 0.025;
  const estimatedMonthlyCommission = (estimatedPlatformRevenue * (revShareRate / 100)).toFixed(2);

  const faqs = [
    {
      q: "What is Bivaax Partners and how does it work?",
      a: "Bivaax Partners is our official affiliate marketing program. It enables content creators, community leaders, digital marketers, and trading experts to monetize their traffic. By promoting Bivaax with your unique tracking link, you earn a substantial lifetime commission of up to 80% of platform revenue generated from every trade your referrals make."
    },
    {
      q: "How high is the commission rate?",
      a: "We offer an escalating hybrid Revenue Share structure. You start at 50% flat commission rate of platform revenue, which scales automatically up to 80% based on active referral count. We also support sub-affiliate tiers, allowing you to earn an extra 10% from partners you refer."
    },
    {
      q: "When and how are payouts processed?",
      a: "Affiliate commissions are synchronized instantly in your partner vault. Payout requests are processed every hour with a low minimum threshold of only $10. We support fast withdrawals to verified USDT (TRC-20) addresses as well as other global fiat integrations inside your portal with zero platform charges."
    },
    {
      q: "Do I get dedicated marketing support?",
      a: "Standard, Silver, and VIP affiliates all gain access to our custom promotional hub. This includes landing page builders, interactive analytics dashboards, custom campaign tracking (Sub-IDs), localized brand kits, high-converting banner ads, and a highly responsive 24/7 dedicated partner support team."
    },
    {
      q: "Is there any cost to join?",
      a: "None whatsoever. Bivaax Partners is a completely free program. Registration takes less than 2 minutes, and your partner tracking credentials are generated instantly so you can start converting your audience immediately."
    }
  ];

  return (
    <div className="min-h-screen bg-[#1c1d22] text-white font-sans selection:bg-[#ffcf00]/30 overflow-x-hidden">
      <SEO 
        title="Affiliate Program | Earn up to 80% RevShare"
        description="Join the Bivaax Partner Network and earn industry-leading commissions. Lifetime recurring income, high conversion rates, and dedicated support."
        keywords="Bivaax affiliate, Bivaax partner, trading affiliate program, binary options affiliate, earn money trading"
      />
      {/* Decorative ambient gradients */}
      <div className="absolute top-0 left-1/4 w-[500px] h-[500px] rounded-full bg-[#ffcf00]/3 blur-[160px] pointer-events-none" />
      <div className="absolute top-[20%] right-1/4 w-[600px] h-[600px] rounded-full bg-indigo-500/3 blur-[180px] pointer-events-none" />

      {/* HEADER */}
      <header className="fixed top-0 left-0 right-0 h-24 bg-[#1c1d22]/80 backdrop-blur-xl border-b border-white/5 z-50 px-6 md:px-12">
        <div className="max-w-7xl mx-auto h-full flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <Logo size={32} />
            <div className="flex flex-col">
              <span className="text-[10px] text-[#ffcf00] font-black uppercase tracking-widest leading-none mb-0.5">PARTNER NETWORK</span>
            </div>
          </Link>

          <div className="flex items-center gap-4">
            <Link 
              to="/login" 
              className="px-6 py-3 rounded-xl text-sm font-bold text-gray-300 hover:text-white transition-colors"
            >
              Partner Sign In
            </Link>
            <Link 
              to="/register" 
              className="bg-[#ffcf00] hover:bg-[#ffcf00]/90 text-black px-6 py-3 rounded-xl text-sm font-black transition-all shadow-lg shadow-[#ffcf00]/10 hover:shadow-[#ffcf00]/20 flex items-center gap-2 group active:scale-95"
            >
              Join Program
              <ArrowRight size={16} className="transform group-hover:translate-x-0.5 transition-transform" />
            </Link>
          </div>
        </div>
      </header>

      {/* HERO SECTION */}
      <section className="pt-40 pb-20 px-6 md:px-12 relative">
        <div className="max-w-5xl mx-auto text-center space-y-8">
          <motion.div 
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/5 border border-white/10 text-[#ffcf00] text-xs font-black tracking-widest uppercase mb-2"
          >
            <Award size={14} /> ELITE GLOBAL PARTNERSHIP
          </motion.div>

          <motion.h1 
            initial={{ opacity: 0, y: 25 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.1 }}
            className="text-4xl md:text-7xl font-sans font-black tracking-tighter leading-none"
          >
            Earn Up To <span className="text-[#ffcf00] relative inline-block">80% RevShare</span> <br className="hidden md:block"/>
            With The Elite Partner Program
          </motion.h1>

          <motion.p 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.2 }}
            className="text-gray-400 text-lg md:text-xl max-w-2xl mx-auto font-medium leading-relaxed"
          >
            Monetize your audience, channel, or network with the industry's highest continuous payout tier list. Access precision live analytics, custom Sub-ID links, and 24-hour dedicated support.
          </motion.p>

          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, delay: 0.3 }}
            className="pt-6 flex flex-col sm:flex-row items-center justify-center gap-4"
          >
            <Link 
              to="/register" 
              className="w-full sm:w-auto bg-[#ffcf00] hover:bg-[#ffcf00]/90 text-black px-10 py-5 rounded-2xl font-black transition-all hover:scale-[1.02] active:scale-[0.98] shadow-2xl shadow-[#ffcf00]/15 flex items-center justify-center gap-3 uppercase tracking-widest text-sm"
            >
              Become a Partner Now
              <ArrowRight size={18} strokeWidth={2.5} />
            </Link>
            <Link 
              to="/login"
              className="w-full sm:w-auto bg-white/5 hover:bg-white/10 text-white border border-white/10 px-10 py-5 rounded-2xl font-bold transition-all flex items-center justify-center gap-2 text-sm"
            >
              Access Member Dashboard
            </Link>
          </motion.div>
        </div>
      </section>

      {/* CORE STATS GRID */}
      <section className="py-16 px-6 md:px-12 max-w-7xl mx-auto">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          {[
            { label: "REVSHARE COMMISSION", value: "Up to 80%", desc: "The highest baseline and tiered residual revenue returns in the digital fintech sector." },
            { label: "MINIMUM PAYOUT", value: "$10.00", desc: "Super low payout trigger limits with instantaneous processing anytime, day or night." },
            { label: "COOKIE LIFETIME", value: "365 Days", desc: "Long-tail tracking keeps cookie cookies active for a full year ensuring all referral conversions are recorded." },
            { label: "SUPPORT NETWORK", value: "24/7/365", desc: "Direct access to designated account optimization managers to level up conversions." }
          ].map((item, i) => (
            <div key={`core-stat-${i}`} className="bg-[#22232a] border border-white/5 rounded-3xl p-8 hover:border-white/10 transition-colors">
              <span className="text-[10px] text-gray-500 font-black tracking-widest uppercase block mb-3">{item.label}</span>
              <div className="text-3xl md:text-4xl font-black text-white hover:text-[#ffcf00] transition-colors mb-2 tracking-tight">{item.value}</div>
              <p className="text-sm text-gray-400 font-medium leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* INTERACTIVE CALCULATOR SECTION */}
      <section className="py-20 px-6 md:px-12 max-w-7xl mx-auto">
        <div className="bg-[#22232a] border border-white/5 rounded-[40px] p-8 md:p-16 relative overflow-hidden grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="absolute right-0 bottom-0 top-0 left-1/3 bg-radial from-[#ffcf00]/3 via-transparent to-transparent pointer-events-none" />

          {/* Controls */}
          <div className="lg:col-span-7 space-y-8 relative z-10">
            <div className="space-y-2">
              <div className="inline-block bg-[#ffcf00]/5 border border-[#ffcf00]/10 text-[#ffcf00] text-[10px] font-black tracking-widest uppercase px-3 py-1.5 rounded-lg">
                Revenue Forecaster
              </div>
              <h2 className="text-3xl md:text-5xl font-black tracking-tight text-white leading-tight">
                Project Your Earnings
              </h2>
              <p className="text-gray-400 text-sm md:text-base max-w-lg font-medium leading-relaxed">
                Drag the parameters below to see how much continuous recurring revenue can be generated based on your user growth curve.
              </p>
            </div>

            {/* Parameter 1: Traders Count */}
            <div className="space-y-4">
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400 font-semibold tracking-wide">Active Referrals</span>
                <span className="text-white font-black text-lg">{tradersCount} <span className="text-xs text-gray-500 font-medium">Traders</span></span>
              </div>
              <input 
                type="range" 
                min="1" 
                max="500" 
                value={tradersCount} 
                onChange={(e) => setTradersCount(Number(e.target.value))}
                className="w-full accent-[#ffcf00] h-1.5 bg-[#1c1d22] rounded-lg cursor-pointer"
              />
              <div className="flex justify-between text-[11px] text-gray-500 font-medium font-mono">
                <span>1 TRADER</span>
                <span>500 TRADERS</span>
              </div>
            </div>

            {/* Parameter 2: Avg Traded Volume */}
            <div className="space-y-4">
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400 font-semibold tracking-wide">Average Monthly Traded Volume (per User)</span>
                <span className="text-white font-black text-lg">${avgTradeVolume.toLocaleString()} <span className="text-xs text-gray-500 font-medium">USD</span></span>
              </div>
              <input 
                type="range" 
                min="500" 
                max="50000" 
                step="500"
                value={avgTradeVolume} 
                onChange={(e) => setAvgTradeVolume(Number(e.target.value))}
                className="w-full accent-[#ffcf00] h-1.5 bg-[#1c1d22] rounded-lg cursor-pointer"
              />
              <div className="flex justify-between text-[11px] text-gray-500 font-medium font-mono">
                <span>$500</span>
                <span>$50,000</span>
              </div>
            </div>
          </div>

          {/* Results Output Block */}
          <div className="lg:col-span-5 bg-[#1c1d22]/90 border border-white/5 rounded-[32px] p-8 md:p-10 relative z-10 text-center flex flex-col justify-between min-h-[380px] shadow-2xl">
            <div className="space-y-1">
              <span className="text-[10px] text-gray-500 font-black tracking-widest uppercase block mb-1">REVENUE SHARE COMMISSION</span>
              <div className="text-5xl md:text-6xl font-black text-[#ffcf00] tracking-tight">{revShareRate}%</div>
              <span className="text-xs text-gray-400 font-semibold">Tier Commission Rate</span>
            </div>

            <div className="py-6 border-y border-white/5">
              <span className="text-[10px] text-gray-500 font-black tracking-widest uppercase block mb-1">ESTIMATED RECURRING MONTHLY REVENUE</span>
              <div className="text-3xl md:text-4xl font-black text-white font-mono tracking-tight">${Number(estimatedMonthlyCommission).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
              <span className="text-[10px] text-gray-400 font-medium mt-1 block">Lifetime dynamic passive index return</span>
            </div>

            <div className="pt-6">
              <Link 
                to="/register" 
                className="w-full bg-[#ffcf00] hover:bg-[#ffcf00]/90 text-black font-black py-4.5 rounded-xl uppercase tracking-widest text-xs flex items-center justify-center gap-2 group transition-all transform active:scale-95"
              >
                Sign Up Instantly
                <ArrowRight size={14} className="transform group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* WHY PARTNER WITH US */}
      <section className="py-20 px-6 md:px-12 max-w-7xl mx-auto space-y-16">
        <div className="text-center space-y-4 max-w-2xl mx-auto">
          <div className="inline-block bg-[#ffcf00]/5 border border-[#ffcf00]/10 text-[#ffcf00] text-[10px] font-black tracking-widest uppercase px-3 py-1.5 rounded-lg">
            Elite Utilities
          </div>
          <h2 className="text-3xl md:text-5xl font-black tracking-tight text-white leading-tight">
            Why Partner with Bivaax?
          </h2>
          <p className="text-gray-400 text-sm md:text-base font-medium leading-relaxed">
            We provide everything you need to successfully market Bivaax to your followers and optimize your conversions quickly.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {[
            {
              icon: Percent,
              title: "Escalating Tiers",
              desc: "Start with 50% flat revenue share. As your referral volume scales, your revenue share rate automatically goes up to an industry-leading 80%."
            },
            {
              icon: ShieldCheck,
              title: "Lifetime Tracking",
              desc: "Our cookies remain active for 365 days. Referral sign-ups are bound to your affiliate ID permanently, securing lifetime recurring commissions."
            },
            {
              icon: Zap,
              title: "Real-time Payouts",
              desc: "Request withdrawals at any hour of the day. Payout transactions are dispatched within 2 hours starting from a low $10 minimum barrier."
            },
            {
              icon: Globe,
              title: "Multi-Language Tools",
              desc: "Access localized marketing assets, landing pages, banners, copy packages, and product videos translateable in 15+ world languages."
            },
            {
              icon: PieChart,
              title: "Precision Analytics",
              desc: "Deep-dive into commission attribution tracking, user active volume feeds, and referral conversions count on our dedicated partner terminal."
            },
            {
              icon: MessageSquare,
              title: "Dedicated Manager",
              desc: "Work closely with our expert monetization managers who can help you optimize campaign funnels, arrange custom contests, or adjust billing parameters."
            }
          ].map((feature, i) => (
            <div key={`aff-feat-${i}`} className="bg-[#22232a] border border-white/5 rounded-3xl p-8 hover:border-white/10 transition-colors space-y-4">
              <div className="w-12 h-12 bg-white/5 border border-white/10 rounded-xl flex items-center justify-center text-[#ffcf00]">
                <feature.icon size={22} />
              </div>
              <h3 className="text-xl font-black text-white tracking-wide">{feature.title}</h3>
              <p className="text-sm text-gray-400 font-medium leading-relaxed">{feature.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* DETAILED FAQ ACCORDION */}
      <section className="py-20 px-6 md:px-12 max-w-4xl mx-auto space-y-12">
        <div className="text-center space-y-3">
          <h2 className="text-3xl md:text-5xl font-black tracking-tight text-white">
            Frequently Asked Questions
          </h2>
          <p className="text-gray-400 text-sm md:text-base font-medium">
            Find answers to common questions regarding joining, running, and getting paid from the Bivaax Partner Network.
          </p>
        </div>

        <div className="space-y-4">
          {faqs.map((faq, idx) => (
            <div 
              key={`faq-${idx}`} 
              className="bg-[#22232a] border border-white/5 rounded-2xl overflow-hidden hover:border-white/10 transition-colors"
            >
              <button
                type="button"
                onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                className="w-full flex justify-between items-center p-6 text-left focus:outline-none"
              >
                <span className="font-bold text-base md:text-lg text-white leading-snug">{faq.q}</span>
                <ChevronDown 
                  size={18} 
                  className={`text-gray-500 transition-transform ${openFaq === idx ? "transform rotate-180 text-[#ffcf00]" : ""}`}
                />
              </button>
              {openFaq === idx && (
                <div className="px-6 pb-6 text-sm md:text-base text-gray-400 leading-relaxed font-medium">
                  {faq.a}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* FOOTER */}
      <footer className="bg-[#15161b] border-t border-white/5 py-16 px-6 md:px-12 text-center text-gray-500 text-sm space-y-6">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-center gap-6">
          <div className="flex items-center gap-2">
            <Logo size={24} />
            <span className="font-black text-white text-sm tracking-tight">bivaax</span>
          </div>
          <div className="flex gap-6 font-medium">
            <Link to="/about-us" className="hover:text-white transition-colors">About Us</Link>
            <Link to="/help-center" className="hover:text-white transition-colors">Help Center</Link>
            <Link to="/login" className="hover:text-white transition-colors">Access Portal</Link>
          </div>
        </div>
        <p className="max-w-4xl mx-auto text-xs text-gray-600 leading-relaxed font-medium">
          Disclaimer: Bivaax provides speculative derivative instruments which carry high investment rewards and severe financial risks. Ensure you trade fully within your limits, understand our terms of service and are of legal trading age.
        </p>
        <p className="text-xs text-gray-600 font-bold tracking-wider">
          © {new Date().getFullYear()} BIVAAX PARTNERS INC. ALL RIGHTS RESERVED.
        </p>
      </footer>
    </div>
  );
}
