import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'stores/auth_store.dart';
import 'pages/login_page.dart';
import 'pages/dashboard_page.dart';
import 'pages/map_page.dart';
import 'pages/sos_page.dart';
import 'services/sos_flow_service.dart';
import 'services/active_operation_service.dart';
import 'services/resume_service.dart';

class OperatorApp extends ConsumerStatefulWidget {
  const OperatorApp({super.key});

  @override
  ConsumerState<OperatorApp> createState() => _OperatorAppState();
}

class _OperatorAppState extends ConsumerState<OperatorApp>
    with WidgetsBindingObserver {
  ProviderSubscription<AuthState>? _authSub;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    ActiveOperationService.instance.load();
    _authSub = ref.listenManual<AuthState>(authProvider, (previous, next) {
      if (next.isAuthenticated) {
        SosFlowService.instance.start(
          userId: next.userId,
          cidadeId: next.cidadeId,
          userName: next.nome,
        );
        SosFlowService.instance.updateAuth(
          userId: next.userId,
          cidadeId: next.cidadeId,
          userName: next.nome,
        );
        ResumeService.instance.start(
          userId: next.userId,
          cidadeId: next.cidadeId,
        );
      } else if (previous?.isAuthenticated == true) {
        SosFlowService.instance.dispose();
        ResumeService.instance.dispose();
      }
    }, fireImmediately: true);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    super.didChangeAppLifecycleState(state);
    if (state == AppLifecycleState.resumed) {
      // App returned to foreground — revalidate active operation
      final auth = ref.read(authProvider);
      if (auth.isAuthenticated) {
        ResumeService.instance.check();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);

    return MaterialApp(
      title: 'Patrulha Alerta - Operador',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF1B5E20),
          brightness: Brightness.light,
        ),
        useMaterial3: true,
        visualDensity: VisualDensity.standard,
        appBarTheme: const AppBarTheme(centerTitle: true, elevation: 0),
      ),
      darkTheme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF1B5E20),
          brightness: Brightness.dark,
        ),
        useMaterial3: true,
        visualDensity: VisualDensity.standard,
      ),
      themeMode: ThemeMode.system,
      home: auth.isLoading
          ? const _SplashScreen()
          : auth.isAuthenticated
          ? const DashboardPage()
          : const LoginPage(),
      routes: {
        '/login': (_) => const LoginPage(),
        '/dashboard': (_) => const DashboardPage(),
        '/map': (_) => const MapPage(),
        '/sos': (_) => const SosPage(),
      },
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _authSub?.close();
    SosFlowService.instance.dispose();
    ResumeService.instance.dispose();
    super.dispose();
  }
}

class _SplashScreen extends StatelessWidget {
  const _SplashScreen();

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(Icons.shield, size: 80, color: Color(0xFF1B5E20)),
            SizedBox(height: 16),
            Text(
              'Patrulha Alerta',
              style: TextStyle(fontSize: 24, fontWeight: FontWeight.bold),
            ),
            SizedBox(height: 8),
            Text('Operador'),
            SizedBox(height: 32),
            CircularProgressIndicator(),
          ],
        ),
      ),
    );
  }
}
