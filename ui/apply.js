    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        /* The bound translator reads the active language on every call, so the
         * page re-renders in the new language when the user switches it. */
        const t = ctx.locale.bind(NS)

        /* Register the flat dictionaries the locale service resolves keys in. */
        ctx.effect(() => ctx.locale.register(NS, { en: enFlat, zh: zhFlat }),
          'basalt: dictionaries')

        /* A settings page of its own, like the Qoder CN and WorkBuddy pages,
         * not a row inside the built-in plugin inventory. */
        ctx.effect(
          () => ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section',
            id: 'basalt',
            order: 60,
            label: () => t('meta.title'),
            locale: NS,
          }, (props) => h(BasaltPage, { ...props, ctx, t }))),
          'basalt: settings page',
        )

        /* The page's navigation icon; the shell owns the button and label. */
        ctx.effect(
          () => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
            name: 'settings.section.icon',
            id: 'basalt',
            order: 60,
            label: () => t('meta.title'),
            locale: NS,
          }, BasaltIcon)),
          'basalt: settings icon',
        )
      },
    }
