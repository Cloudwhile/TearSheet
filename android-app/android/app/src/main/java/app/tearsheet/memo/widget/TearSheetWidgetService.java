package app.tearsheet.memo.widget;

import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Paint;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import java.util.ArrayList;
import java.util.List;

import app.tearsheet.memo.R;

public class TearSheetWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new TearSheetRemoteViewsFactory(getApplicationContext());
    }

    private static final class TearSheetRemoteViewsFactory implements RemoteViewsFactory {
        private final Context context;
        private List<WidgetSheetStore.TodoRow> rows = new ArrayList<>();

        TearSheetRemoteViewsFactory(Context context) {
            this.context = context;
        }

        @Override
        public void onCreate() {
            rows = WidgetSheetStore.getTodoRows(context);
        }

        @Override
        public void onDataSetChanged() {
            rows = WidgetSheetStore.getTodoRows(context);
        }

        @Override
        public void onDestroy() {
            rows.clear();
        }

        @Override
        public int getCount() {
            return rows.size();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            if (position < 0 || position >= rows.size()) {
                return null;
            }
            WidgetSheetStore.TodoRow row = rows.get(position);
            RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_todo_item);

            rv.setImageViewResource(
                R.id.widget_todo_check_icon,
                row.checked ? R.drawable.ic_ll_check_on : R.drawable.ic_ll_check_off
            );

            rv.setTextViewText(R.id.widget_todo_text, row.text);
            rv.setTextColor(
                R.id.widget_todo_text,
                row.checked ? Color.parseColor("#786D60") : Color.parseColor("#26211C")
            );
            int paintFlags = row.checked
                ? (Paint.ANTI_ALIAS_FLAG | Paint.STRIKE_THRU_TEXT_FLAG)
                : Paint.ANTI_ALIAS_FLAG;
            rv.setInt(R.id.widget_todo_text, "setPaintFlags", paintFlags);

            if (row.stampSummary != null && !row.stampSummary.isEmpty()) {
                rv.setViewVisibility(R.id.widget_todo_stamp, View.VISIBLE);
                rv.setTextViewText(R.id.widget_todo_stamp, row.stampSummary);
            } else {
                rv.setViewVisibility(R.id.widget_todo_stamp, View.GONE);
            }

            Intent fillIn = new Intent();
            fillIn.putExtra(TearSheetWidgetProvider.EXTRA_BLOCK_ID, row.blockId);
            rv.setOnClickFillInIntent(R.id.widget_item_root, fillIn);

            return rv;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }
    }
}
