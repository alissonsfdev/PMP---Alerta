class AppConfig {
  // Supabase - loaded from environment or build config
  static const String supabaseUrl = String.fromEnvironment(
    'SUPABASE_URL',
    defaultValue: 'https://yirhhgziksqnqhdobewc.supabase.co',
  );
  static const String supabaseAnonKey = String.fromEnvironment(
    'SUPABASE_ANON_KEY',
    defaultValue: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlpcmhoZ3ppa3NxbnFoZG9iZXdjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzIxMTYwMzEsImV4cCI6MjA4NzY5MjAzMX0.fRCK9QREndcz4wxGfHQ2ym0k6E7Au4AVc0TVVJJbMiU',
  );

  // Patrol defaults
  static const int defaultGeofenceRadiusM = 30;
  static const int dwellTimeLowS = 60;
  static const int dwellTimeMediumS = 90;
  static const int dwellTimeHighS = 120;
  static const int dwellTimeCriticalS = 120;
  static const int dwellTimeVisitS = 300;

  // Tracking intervals
  static const int highFrequencyMs = 3000;
  static const int lowFrequencyMs = 10000;
  static const double stationarySpeedMps = 0.8;

  // Realtime
  static const int fleetUpdateIntervalMs = 5000;
  static const int staleCleanupS = 120;

  // Navigation
  static const int navigationDebounceMs = 2500;

  // Map
  static const double defaultZoom = 14.0;
  static const double navigationZoom = 18.3;
}
