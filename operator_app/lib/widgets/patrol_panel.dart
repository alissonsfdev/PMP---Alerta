import 'package:flutter/material.dart';
import '../stores/patrol_store.dart';

class PatrolPanel extends StatefulWidget {
  final PatrolState patrol;
  final VoidCallback onStartExecution;
  final VoidCallback onPause;
  final VoidCallback onResume;
  final VoidCallback onCheckIn;

  const PatrolPanel({
    super.key,
    required this.patrol,
    required this.onStartExecution,
    required this.onPause,
    required this.onResume,
    required this.onCheckIn,
  });

  @override
  State<PatrolPanel> createState() => _PatrolPanelState();
}

class _PatrolPanelState extends State<PatrolPanel> {
  bool _minimized = false;

  @override
  void didUpdateWidget(covariant PatrolPanel old) {
    super.didUpdateWidget(old);
    // Auto-expand when entering dwell zone
    if (widget.patrol.isDwelling && !old.patrol.isDwelling) {
      _minimized = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final patrol = widget.patrol;

    return GestureDetector(
      onVerticalDragEnd: (details) {
        if (details.primaryVelocity != null) {
          setState(() {
            _minimized = details.primaryVelocity! > 200;
          });
        }
      },
      onTap: () {
        if (_minimized) setState(() => _minimized = false);
      },
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 250),
        curve: Curves.easeOut,
        decoration: BoxDecoration(
          color: theme.colorScheme.surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.15),
              blurRadius: 10,
              offset: const Offset(0, -2),
            ),
          ],
        ),
        child: SafeArea(
          top: false,
          child: Padding(
            padding: EdgeInsets.symmetric(
              horizontal: 16,
              vertical: _minimized ? 8 : 16,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                // Drag handle
                Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.3),
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
                if (_minimized) ...[
                  const SizedBox(height: 6),
                  _MinimizedBar(patrol: patrol),
                ] else ...[
                  const SizedBox(height: 12),
                  _ExpandedContent(
                    patrol: patrol,
                    onStartExecution: widget.onStartExecution,
                    onPause: widget.onPause,
                    onResume: widget.onResume,
                    onCheckIn: widget.onCheckIn,
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Compact single-line when minimized
class _MinimizedBar extends StatelessWidget {
  final PatrolState patrol;
  const _MinimizedBar({required this.patrol});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final phaseColor = switch (patrol.phase) {
      PatrolPhase.idle => Colors.grey,
      PatrolPhase.active => const Color(0xFF2E7D32),
      PatrolPhase.paused => Colors.orange,
    };

    return Row(
      children: [
        Icon(Icons.directions_car, color: phaseColor, size: 20),
        const SizedBox(width: 8),
        Text(
          'C${patrol.cycleNumber}: ${patrol.visitedCount}/${patrol.totalCount}',
          style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
        ),
        if (patrol.currentTargetName != null) ...[
          const SizedBox(width: 8),
          const Icon(Icons.arrow_forward_ios, size: 10),
          const SizedBox(width: 4),
          Expanded(
            child: Text(
              patrol.currentTargetName!,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12,
                color: theme.colorScheme.onSurface.withValues(alpha: 0.7),
              ),
            ),
          ),
        ],
        if (patrol.isDwelling && patrol.dwellTotalSeconds > 0) ...[
          const SizedBox(width: 8),
          _MiniProgressRing(
            remaining: patrol.dwellRemainingSeconds,
            total: patrol.dwellTotalSeconds,
          ),
        ],
        const Icon(Icons.keyboard_arrow_up, size: 20),
      ],
    );
  }
}

class _MiniProgressRing extends StatelessWidget {
  final int remaining;
  final int total;
  const _MiniProgressRing({required this.remaining, required this.total});

  @override
  Widget build(BuildContext context) {
    final progress = total > 0 ? (total - remaining) / total : 0.0;
    return SizedBox(
      width: 28,
      height: 28,
      child: Stack(
        alignment: Alignment.center,
        children: [
          CircularProgressIndicator(
            value: progress,
            strokeWidth: 3,
            backgroundColor: const Color(0xFF2E7D32).withValues(alpha: 0.2),
            valueColor: const AlwaysStoppedAnimation<Color>(Color(0xFF2E7D32)),
          ),
          Text(
            '$remaining',
            style: const TextStyle(fontSize: 9, fontWeight: FontWeight.bold),
          ),
        ],
      ),
    );
  }
}

/// Full content when expanded
class _ExpandedContent extends StatelessWidget {
  final PatrolState patrol;
  final VoidCallback onStartExecution;
  final VoidCallback onPause;
  final VoidCallback onResume;
  final VoidCallback onCheckIn;

  const _ExpandedContent({
    required this.patrol,
    required this.onStartExecution,
    required this.onPause,
    required this.onResume,
    required this.onCheckIn,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        // Status row
        Row(
          children: [
            _PhaseIcon(phase: patrol.phase),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    _phaseLabel,
                    style: const TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 16,
                    ),
                  ),
                  Text(
                    'C${patrol.cycleNumber}: ${patrol.visitedCount}/${patrol.totalCount} ${patrol.activePatrol?.isPostoMode == true ? 'postos' : 'assistidas'}',
                    style: theme.textTheme.bodySmall,
                  ),
                ],
              ),
            ),
          ],
        ),

        // Current target
        if (patrol.currentTargetName != null) ...[
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              color: theme.colorScheme.primaryContainer,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Row(
              children: [
                const Icon(Icons.person_pin, size: 20),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    patrol.currentTargetName!,
                    style: const TextStyle(fontWeight: FontWeight.w500),
                  ),
                ),
              ],
            ),
          ),
        ],

        // â”€â”€ Check-in Progress Balloon â”€â”€
        if (patrol.isDwelling && patrol.dwellTotalSeconds > 0) ...[
          const SizedBox(height: 10),
          _CheckInProgressBalloon(patrol: patrol),
        ],

        // â”€â”€ Location Changed Warning Banner â”€â”€
        if (patrol.locationChangedWarning != null) ...[
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: Colors.amber.shade700,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Row(
              children: [
                const Icon(Icons.location_on, color: Colors.white, size: 18),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    patrol.locationChangedWarning!,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],

        const SizedBox(height: 12),

        // Action buttons
        LayoutBuilder(
          builder: (context, constraints) {
            final stacked = constraints.maxWidth < 340;
            final buttons = <Widget>[];

            if (patrol.phase == PatrolPhase.idle) {
              buttons.add(
                FilledButton.icon(
                  onPressed: onStartExecution,
                  icon: const Icon(Icons.play_arrow),
                  label: const Text('Iniciar Execução'),
                ),
              );
            }
            if (patrol.phase == PatrolPhase.active) {
              buttons.add(
                FilledButton.icon(
                  onPressed: onCheckIn,
                  icon: const Icon(Icons.check),
                  label: const Text('Check-in'),
                  style: FilledButton.styleFrom(
                    backgroundColor: const Color(0xFF2E7D32),
                  ),
                ),
              );
              buttons.add(
                OutlinedButton.icon(
                  onPressed: onPause,
                  icon: const Icon(Icons.pause),
                  label: const Text('Pausar'),
                ),
              );
            }
            if (patrol.phase == PatrolPhase.paused) {
              buttons.add(
                FilledButton.icon(
                  onPressed: onResume,
                  icon: const Icon(Icons.play_arrow),
                  label: const Text('Retomar'),
                ),
              );
            }

            if (stacked || buttons.length == 1) {
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (var i = 0; i < buttons.length; i++) ...[
                    buttons[i],
                    if (i < buttons.length - 1) const SizedBox(height: 8),
                  ],
                ],
              );
            }

            return Row(
              children: [
                for (var i = 0; i < buttons.length; i++) ...[
                  Expanded(child: buttons[i]),
                  if (i < buttons.length - 1) const SizedBox(width: 8),
                ],
              ],
            );
          },
        ),
        if (patrol.isLoading)
          const Padding(
            padding: EdgeInsets.only(top: 8),
            child: LinearProgressIndicator(),
          ),
      ],
    );
  }

  String get _phaseLabel => switch (patrol.phase) {
    PatrolPhase.idle => 'Patrulha DisponÃ­vel',
    PatrolPhase.active => 'Em Patrulha',
    PatrolPhase.paused => 'Pausada',
  };
}

/// Prominent check-in progress balloon with gradient
class _CheckInProgressBalloon extends StatelessWidget {
  final PatrolState patrol;
  const _CheckInProgressBalloon({required this.patrol});

  @override
  Widget build(BuildContext context) {
    final elapsed = patrol.dwellTotalSeconds - patrol.dwellRemainingSeconds;
    final progress = patrol.dwellTotalSeconds > 0
        ? elapsed / patrol.dwellTotalSeconds
        : 0.0;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [Color(0xFF1B5E20), Color(0xFF2E7D32)],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(14),
        boxShadow: [
          BoxShadow(
            color: const Color(0xFF2E7D32).withValues(alpha: 0.35),
            blurRadius: 12,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.timer, size: 22, color: Colors.white),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  'Check-in automÃ¡tico em ${patrol.dwellRemainingSeconds}s',
                  style: const TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 15,
                    color: Colors.white,
                  ),
                ),
              ),
              SizedBox(
                width: 40,
                height: 40,
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    CircularProgressIndicator(
                      value: progress,
                      strokeWidth: 4,
                      backgroundColor: Colors.white.withValues(alpha: 0.25),
                      valueColor: const AlwaysStoppedAnimation<Color>(
                        Colors.white,
                      ),
                    ),
                    Text(
                      '${patrol.dwellRemainingSeconds}',
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.bold,
                        fontSize: 13,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          ClipRRect(
            borderRadius: BorderRadius.circular(5),
            child: LinearProgressIndicator(
              value: progress,
              minHeight: 10,
              backgroundColor: Colors.white.withValues(alpha: 0.2),
              valueColor: const AlwaysStoppedAnimation<Color>(Colors.white),
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              const Icon(
                Icons.person_pin_circle,
                size: 16,
                color: Colors.white70,
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  patrol.currentTargetName ?? 'Assistida',
                  style: const TextStyle(
                    fontSize: 13,
                    color: Colors.white70,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
              Text(
                '${elapsed}s / ${patrol.dwellTotalSeconds}s',
                style: const TextStyle(fontSize: 12, color: Colors.white70),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _PhaseIcon extends StatelessWidget {
  final PatrolPhase phase;
  const _PhaseIcon({required this.phase});

  @override
  Widget build(BuildContext context) {
    final (icon, color) = switch (phase) {
      PatrolPhase.idle => (Icons.directions_car_outlined, Colors.grey),
      PatrolPhase.active => (Icons.directions_car, const Color(0xFF2E7D32)),
      PatrolPhase.paused => (Icons.pause_circle, Colors.orange),
    };

    return CircleAvatar(
      backgroundColor: color.withValues(alpha: 0.15),
      child: Icon(icon, color: color),
    );
  }
}
