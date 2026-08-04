const Header = () => {
  return (
    <header className="bg-gradient-to-r from-primary-600 to-purple-600 text-white shadow-lg">
      <div className="container mx-auto px-4 py-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold">SEO Readiness Checker</h1>
            <p className="text-primary-100 mt-1">
              Analyze your website's SEO performance in seconds
            </p>
          </div>
          <div className="hidden md:block">
            <div className="flex items-center space-x-4 text-sm">
              <div className="bg-white/10 px-4 py-2 rounded-lg backdrop-blur">
                <span className="font-semibold">Free Tool</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};

export default Header;
